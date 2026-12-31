import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Socket } from 'node:net';
import tls from 'node:tls';
import type { RunCa } from './ca.ts';
import { classifyForward } from './forward-list.ts';
import type { ForwardClass } from './forward-list.ts';
import { COLLECTOR_ORIGIN } from '../origins.ts';

export const SERVER_REPORT_PATH = '/server-tag-report';

/** Selects by origin and path only, never by method: the report branch answers a GET too. */
export function isServerReportUrl(url: URL): boolean {
  return url.origin === COLLECTOR_ORIGIN && url.pathname === SERVER_REPORT_PATH;
}

export interface ProxyRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
  /** False when the body was longer than the limit and `body` holds only the start. */
  readonly bodyComplete: boolean;
  readonly receivedAt: number;
}

export interface ProxyResponse {
  readonly status: number;
  readonly headers?: Record<string, string>;
  readonly body?: string | Uint8Array;
}

export type ProxyHandler = (request: ProxyRequest) => ProxyResponse | Promise<ProxyResponse>;

export interface RecordingProxyOptions {
  /** A loopback or private address. Never a wildcard address. */
  readonly host: string;
  /** 0 picks a free port. */
  readonly port: number;
  readonly ca: RunCa;
  readonly handler: ProxyHandler;
  /** The only way a request leaves the machine. Called for forward-list matches only. */
  readonly forward: ProxyHandler;
  /** Called for a call to the server report path, which is answered 204 and never reaches `handler`. */
  readonly report?: (request: ProxyRequest) => void;
  /**
   * Called for a request bound for `handler` whose connection closed before its body was read, so no handler saw it.
   * Not called once `close()` has begun.
   */
  readonly onIncomplete?: () => void;
  readonly idleTimeoutMs?: number;
  readonly maxBodyBytes?: number;
}

export type PassThroughCounts = Record<ForwardClass, number>;

/** How each forward of a class was answered. The four counts add up to the class's `passThrough` count. */
export interface ForwardAnswers {
  /** Status below 400. */
  ok: number;
  /** Status 400 or more. */
  errorStatus: number;
  /** No answer: the forward threw, from a connection error or its time limit. */
  failed: number;
  /** Still open when the counts were read. */
  unanswered: number;
}

export type PassThroughAnswers = Record<ForwardClass, ForwardAnswers>;

export interface RecordingProxy {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  /** The per-run secret. Send it as the password of `Proxy-Authorization: Basic`. */
  readonly credential: string;
  passThrough(): PassThroughCounts;
  passThroughAnswers(): PassThroughAnswers;
  /** Requests answered 407 for a missing or wrong credential. */
  refused(): number;
  close(): Promise<void>;
}

const USERNAME = 'tagreeve';
const MAX_BODY_BYTES = 1024 * 1024;
const IDLE_TIMEOUT_MS = 30_000;
const UNSPECIFIED_ADDRESSES = new Set(['0.0.0.0', '::', '::ffff:0.0.0.0']);

/** True for every spelling of an unspecified address, and for an empty host (which binds all interfaces). */
function isUnspecifiedHost(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '');
  if (bare === '') return true;
  try {
    const normalized = new URL(`http://${bare.includes(':') ? `[${bare}]` : bare}`).hostname.replace(/^\[|\]$/g, '');
    return UNSPECIFIED_ADDRESSES.has(normalized) || normalized === '::ffff:0:0';
  } catch {
    return false;
  }
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

interface Target {
  readonly hostname: string;
  readonly origin: string;
}

function parseConnectTarget(authority: string | undefined): Target | undefined {
  if (!authority) return undefined;
  try {
    const u = new URL(`https://${authority}`);
    if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) return undefined;
    const port = u.port === '' ? '443' : u.port;
    const hostname = u.hostname.replace(/^\[|\]$/g, '');
    if (hostname === '') return undefined;
    return { hostname, origin: `https://${u.hostname}${port === '443' ? '' : `:${port}`}` };
  } catch {
    return undefined;
  }
}

export async function createRecordingProxy(options: RecordingProxyOptions): Promise<RecordingProxy> {
  if (isUnspecifiedHost(options.host)) throw new Error('The proxy must not listen on a wildcard address.');
  const credential = randomBytes(24).toString('base64url');
  const expected = digest(`Basic ${Buffer.from(`${USERNAME}:${credential}`).toString('base64')}`);
  const idleMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const maxBody = options.maxBodyBytes ?? MAX_BODY_BYTES;
  const counts: PassThroughCounts = { serverjs: 0, config: 0, destination: 0 };
  const settled: Record<ForwardClass, { ok: number; errorStatus: number; failed: number }> = {
    serverjs: { ok: 0, errorStatus: 0, failed: 0 },
    config: { ok: 0, errorStatus: 0, failed: 0 },
    destination: { ok: 0, errorStatus: 0, failed: 0 },
  };
  // A forward that ends because the proxy closed must not move a count: the answers were read before close.
  let closed = false;
  let refusedCount = 0;
  const sockets = new Set<Duplex>();
  const tunnelTargets = new WeakMap<Duplex, Target>();
  const contexts = new Map<string, tls.SecureContext>();

  function track(socket: Duplex & { setTimeout?: (ms: number) => unknown }): void {
    sockets.add(socket);
    socket.setTimeout?.(idleMs);
    socket.on('timeout', () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
  }

  function authorized(headers: IncomingHttpHeaders): boolean {
    const given = headers['proxy-authorization'];
    if (typeof given !== 'string') return false;
    return timingSafeEqual(digest(given), expected);
  }

  function reject407(res: ServerResponse): void {
    refusedCount += 1;
    res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="tagreeve"', 'Content-Length': '0', Connection: 'close' });
    res.end();
  }

  async function readBody(req: IncomingMessage): Promise<{ body: Buffer; complete: boolean }> {
    const chunks: Buffer[] = [];
    let size = 0;
    let complete = true;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      if (size >= maxBody) {
        complete = false;
        continue;
      }
      const room = maxBody - size;
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      if (part.length < chunk.length) complete = false;
      chunks.push(part);
      size += part.length;
    }
    return { body: Buffer.concat(chunks), complete };
  }

  async function dispatch(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const receivedAt = Date.now();
    const method = req.method ?? 'GET';
    const isReport = Boolean(options.report) && isServerReportUrl(url);
    const forwardClass = isReport ? undefined : classifyForward(method, url);
    let read: { body: Buffer; complete: boolean };
    try {
      read = await readBody(req);
      if (!req.complete) throw new Error('closed before the end of the request');
    } catch (error) {
      if (!isReport && !forwardClass && !closed) options.onIncomplete?.();
      throw error;
    }
    const { body, complete } = read;
    const headers = { ...req.headers };
    delete headers['proxy-authorization'];
    const request: ProxyRequest = {
      method,
      url: url.href,
      headers,
      body,
      bodyComplete: complete,
      receivedAt,
    };
    let answer: ProxyResponse;
    try {
      if (options.report && isReport) {
        try {
          options.report(request);
        } catch {
          // The container is answered either way.
        }
        res.writeHead(204).end();
        return;
      }
      if (forwardClass) {
        counts[forwardClass] += 1;
        try {
          answer = await options.forward(request);
        } catch (error) {
          if (!closed) settled[forwardClass].failed += 1;
          throw error;
        }
        if (!closed) settled[forwardClass][answer.status < 400 ? 'ok' : 'errorStatus'] += 1;
      } else {
        answer = await options.handler(request);
      }
    } catch {
      answer = { status: 502 };
    }
    res.writeHead(answer.status, answer.headers);
    res.end(answer.body);
  }

  function onPlainRequest(req: IncomingMessage, res: ServerResponse): void {
    if (!authorized(req.headers)) {
      reject407(res);
      return;
    }
    let url: URL;
    try {
      url = new URL(req.url ?? '');
    } catch {
      res.writeHead(400, { 'Content-Length': '0' }).end();
      return;
    }
    if (url.protocol !== 'http:') {
      res.writeHead(400, { 'Content-Length': '0' }).end();
      return;
    }
    dispatch(req, res, url).catch(() => res.destroy());
  }

  function onTunnelRequest(req: IncomingMessage, res: ServerResponse): void {
    const target = tunnelTargets.get(req.socket);
    if (!target || !req.url?.startsWith('/')) {
      res.writeHead(400, { 'Content-Length': '0' }).end();
      return;
    }
    let url: URL;
    try {
      url = new URL(target.origin + req.url);
    } catch {
      res.writeHead(400, { 'Content-Length': '0' }).end();
      return;
    }
    if (url.origin !== target.origin) {
      res.writeHead(400, { 'Content-Length': '0' }).end();
      return;
    }
    dispatch(req, res, url).catch(() => res.destroy());
  }

  function secureContextFor(hostname: string): tls.SecureContext {
    let context = contexts.get(hostname);
    if (!context) {
      const leaf = options.ca.leafFor(hostname);
      context = tls.createSecureContext({ key: leaf.keyPem, cert: leaf.certPem });
      contexts.set(hostname, context);
    }
    return context;
  }

  const tunnelServer = http.createServer(onTunnelRequest);
  const server = http.createServer(onPlainRequest);

  // The target is never dialled: the client's TLS ends here, at a certificate from the run's CA.
  server.on('connect', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    track(socket);
    if (!authorized(req.headers)) {
      refusedCount += 1;
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="tagreeve"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const target = parseConnectTarget(req.url);
    if (!target) {
      socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head.length > 0) socket.unshift(head);
    const secure = new tls.TLSSocket(socket as Socket, {
      isServer: true,
      secureContext: secureContextFor(target.hostname),
    });
    tunnelTargets.set(secure, target);
    track(secure);
    tunnelServer.emit('connection', secure);
  });
  server.on('connection', (socket) => track(socket));

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (address && typeof address === 'object' && isUnspecifiedHost(address.address)) {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new Error('The proxy must not listen on a wildcard address.');
  }
  const port = typeof address === 'object' && address ? address.port : options.port;

  return {
    host: options.host,
    port,
    username: USERNAME,
    credential,
    passThrough: () => ({ ...counts }),
    passThroughAnswers: () => {
      const out = {} as PassThroughAnswers;
      for (const forwardClass of Object.keys(counts) as ForwardClass[]) {
        const { ok, errorStatus, failed } = settled[forwardClass];
        out[forwardClass] = { ok, errorStatus, failed, unanswered: counts[forwardClass] - ok - errorStatus - failed };
      }
      return out;
    },
    refused: () => refusedCount,
    async close() {
      closed = true;
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
