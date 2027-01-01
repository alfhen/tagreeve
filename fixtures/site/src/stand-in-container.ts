#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { readServerTagReporterTemplate, readTemplateSections } from '../../../packages/recorder/src/gtm-templates/tpl.ts';
import { runSandbox } from '../../../packages/recorder/src/gtm-templates/sandbox.test-helper.ts';

export const FIXTURE_AUTH = 'pw-fixture-auth';
export const FIXTURE_PINTEREST_TOKEN = 'pw-fixture-pinterest-token';
const PINTEREST_URL = 'https://api.pinterest.com/v5/ad_accounts/100000000000002/events';
const CONTAINER_URL = `https://www.googletagmanager.com/server.js?id=GTM-PWTEST1&gtm_auth=${FIXTURE_AUTH}`;
const DESTINATION_BASE = 'https://www.googletagmanager.com/s/gtag/destination?id=';
const DEFAULT_DESTINATION = 'G-PWTEST0001';
/** The config answer names the destinations to load as `destinations=G-PWTEST0001,G-PWTEST0002`. An answer that names none loads `G-PWTEST0001` alone. */
const DESTINATIONS_IN_BODY = /destinations=([A-Za-z0-9,-]+)/;
/** The line a container logs for a destination that did not load. The record keeps only its category. */
export const DESTINATION_FAILURE_LINE = "TypeError: Cannot read properties of undefined (reading 'data')";
const DESTINATION_SETTLE_MS = 1000;
const TRIGGER_PATHS = new Set(['/g/collect', '/pixel', '/capi']);
/** The query value that makes the stand-in run the shipped server tag reporter template: `?tagreport=server`. */
export const OPT_IN_PARAM = 'tagreport';
export const OPT_IN_VALUE = 'server';
/** A second opt-in value: the event's only tag is the reporter itself. */
export const OPT_IN_SELF_ONLY_VALUE = 'server-self';
export const REPORT_CONTAINER = 'GTM-PWTEST1';
export const REPORT_CLIENT = 'GA4';
// The tags the stand-in says ran for the event. One succeeded and one failed.
export const REPORT_TAGS = [
  { id: '201', name: 'GA4 - Purchase', status: 'success', executionTime: 4 },
  { id: '202', name: 'Meta CAPI - Purchase', status: 'failure', executionTime: 7 },
];
// The reporter's own entry, which GTM lists like any tag. Its metadata marks it for the template's self filter.
export const REPORTER_ENTRY = { id: '299', name: 'Tagreeve reporter', status: 'success', executionTime: 1, tagreeveReporter: '1' };
const MAX_DELAY_MS = 5000;
const SOCKET_TIMEOUT_MS = 10_000;
const CLOSE_WAIT_MS = 2000;
export const FIXTURE_CONFIG = Buffer.from(`id=GTM-PWTEST1&env=1&auth=${FIXTURE_AUTH}`).toString('base64');

export interface StandInEnv {
  readonly HTTP_PROXY?: string;
  readonly NODE_EXTRA_CA_CERTS?: string;
  readonly PORT?: string;
}

interface Reply {
  readonly status: number;
  readonly body: string;
}

export interface StandInOptions {
  readonly socketTimeoutMs?: number;
  /** The text of the server template to run. The shipped server tag reporter by default. */
  readonly template?: string;
}

interface HitFields {
  eventName: string;
  eventId: string;
  email: string;
  clientId: string | undefined;
  copyGa4: boolean;
  pinterestEvent: string | undefined;
  optIn: boolean;
  reporterOnly: boolean;
  send: SendMode;
}

/** What the stand-in sends for a hit: everything (the default), nothing, one GA4 call, one call no decoder reads, or calls that go on until it is killed (`late`, `lateforward`). */
type SendMode = 'all' | 'none' | 'ga4' | 'custom' | 'late' | 'lateforward';
const SEND_MODES: readonly SendMode[] = ['none', 'ga4', 'custom', 'late', 'lateforward'];
/**
 * `send=late` and `send=lateforward` keep calling every `LATE_EVERY_MS` until the container is killed, for at most `LATE_FOR_MS`.
 * With `late` each round is one vendor call and one Google load, so the calls never go quiet for the recorder's 1 s, it stops
 * recording at its 5 s limit, and the rounds that follow arrive after the recording stopped. With `lateforward` each round is a
 * Google load only, which is a forward and never a recorded call.
 */
export const LATE_EVERY_MS = 40;
export const LATE_FOR_MS = 12_000;
export const CUSTOM_URL = 'https://collect.pw-custom.example.invalid/hit';
/** Free text that the container logs on a silent hit, which no category pattern reads. The record and the reports must not hold it. */
export const SILENT_FREE_TEXT = 'pw-free-text-marker /private/pw-path?token=pw-fixture-access-token';
export const SILENT_LOGGED_HITS = 2;
/** A fixture-only stand-in for the proxy credential, logged as plain text outside any URL: the runner scrubs URL userinfo before it counts a line, so a marker inside the URL could not show a leak. */
export const SILENT_CREDENTIAL_MARKER = 'tagreeve:pw-fixture-proxy-cred-0123456789@';
export const SILENT_DIAGNOSTIC_LINE = 'No client claimed the request';

/**
 * Stands in for a real server container without Docker. Like the real image it reads only the
 * upper-case HTTP_PROXY, tunnels with CONNECT, and trusts only NODE_EXTRA_CA_CERTS.
 */
export function createStandIn(env: StandInEnv, options: StandInOptions = {}): { listen(): Promise<number>; close(): Promise<void> } {
  const proxyUrl = env.HTTP_PROXY ? new URL(env.HTTP_PROXY) : undefined;
  let ready = false;
  const pending = new Set<Promise<unknown>>();
  const timers = new Set<NodeJS.Timeout>();
  const open = new Set<{ destroy(): unknown }>();
  const socketTimeoutMs = options.socketTimeoutMs ?? SOCKET_TIMEOUT_MS;
  let closing = false;
  let ca: string | undefined;
  let silentLogged = 0;
  let failureTextLogged = 0;
  let destinations: string[] = [DEFAULT_DESTINATION];
  // Without a named list the single default destination is called whatever its answer was, as before the list existed.
  let named = false;
  const loaded = new Set<string>();

  function track<T>(work: Promise<T>): Promise<T> {
    pending.add(work);
    void work.then(
      () => pending.delete(work),
      () => pending.delete(work),
    );
    return work;
  }

  function viaProxy(method: string, target: string, body?: string, extraHeaders: Record<string, string> = {}): Promise<Reply> {
    return new Promise((resolveReply, rejectReply) => {
      if (!proxyUrl || ca === undefined) {
        rejectReply(new Error('HTTP_PROXY and NODE_EXTRA_CA_CERTS are needed'));
        return;
      }
      if (closing) {
        rejectReply(new Error('the stand-in is closing'));
        return;
      }
      const parts = new Set<{ destroy(): unknown }>();
      const use = <T extends { destroy(): unknown }>(part: T): T => {
        parts.add(part);
        open.add(part);
        return part;
      };
      const release = () => {
        clearTimeout(timer);
        for (const part of parts) open.delete(part);
      };
      const resolve = (reply: Reply) => {
        release();
        resolveReply(reply);
      };
      const reject = (error: Error) => {
        release();
        rejectReply(error);
      };
      const timer = setTimeout(() => {
        reject(new Error('the proxy call timed out'));
        for (const part of parts) part.destroy();
      }, socketTimeoutMs);
      const url = new URL(target);
      const auth = Buffer.from(`${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`).toString('base64');
      const connect = use(http.request({
        host: proxyUrl.hostname,
        port: Number(proxyUrl.port),
        method: 'CONNECT',
        path: `${url.hostname}:443`,
        headers: { 'Proxy-Authorization': `Basic ${auth}` },
      }));
      connect.on('error', reject);
      connect.on('connect', (response, socket) => {
        use(socket);
        if (response.statusCode !== 200) {
          socket.destroy();
          reject(new Error(`the proxy answered ${response.statusCode}`));
          return;
        }
        const secure = use(tls.connect({ socket, host: url.hostname, servername: url.hostname, ca }));
        secure.on('error', reject);
        const headers: Record<string, string | number> = body === undefined ? { ...extraHeaders } : { 'content-type': 'text/plain', 'content-length': Buffer.byteLength(body), ...extraHeaders };
        // The agent hands out only the tunnel, and the lookup fails, so a request can never open a direct connection.
        const agent = new http.Agent({ keepAlive: false });
        agent.createConnection = () => secure;
        const refuseLookup: net.LookupFunction = (_host, _options, callback) => callback(new Error('direct connections are not allowed'), '', 4);
        const request = http.request({ agent, lookup: refuseLookup, method, host: url.hostname, path: url.pathname + url.search, headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('error', reject);
          res.on('close', () => {
            if (!res.complete) {
              secure.destroy();
              reject(new Error('the response was cut off'));
            }
          });
          res.on('end', () => {
            secure.destroy();
            resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
          });
        });
        request.on('error', (error) => {
          secure.destroy();
          reject(error);
        });
        request.end(body);
      });
      connect.end();
    });
  }

  async function startUp(): Promise<void> {
    // These lines are what a careless container would log; the runner's scrub has to remove them.
    console.error(`Config ${FIXTURE_CONFIG}`);
    console.error(`Proxy ${env.HTTP_PROXY ?? 'none'}`);
    const fetchOne = async (url: string): Promise<Reply | undefined> => {
      console.error(`Fetching ${url}`);
      try {
        const reply = await viaProxy('GET', url);
        console.error(`Answered ${reply.status}`);
        return reply;
      } catch (error) {
        console.error(`Fetch failed: ${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    };
    const config = await fetchOne(CONTAINER_URL);
    const listed = DESTINATIONS_IN_BODY.exec(config?.body ?? '')?.[1]?.split(',').filter((id) => id !== '');
    if (listed && listed.length > 0) {
      destinations = listed;
      named = true;
    }
    // A held answer must not keep the container from being ready, so the loads get a short time and later hits skip what has not loaded.
    const loads = destinations.map(async (id) => {
      const reply = await fetchOne(`${DESTINATION_BASE}${id}`);
      if (reply?.status === 200 && reply.body !== '') loaded.add(id);
    });
    await Promise.race([Promise.allSettled(loads), new Promise<void>((resolve) => timers.add(setTimeout(resolve, DESTINATION_SETTLE_MS)))]);
    for (const load of loads) track(load);
    ready = true;
  }

  function fieldsOf(url: URL, body: string): HitFields {
    const copyGa4 = url.searchParams.get('ga4') === 'copy';
    const values = new Map<string, string>(url.searchParams);
    try {
      const json: unknown = JSON.parse(body);
      if (json && typeof json === 'object') {
        for (const [key, value] of Object.entries(json)) if (typeof value === 'string') values.set(key, value);
      }
    } catch {
      for (const [key, value] of new URLSearchParams(body)) values.set(key, value);
    }
    const pick = (...names: string[]) => names.map((name) => values.get(name)).find((value) => value !== undefined && value !== '');
    return {
      eventName: pick('event_name', 'ev', 'en') ?? 'Purchase',
      eventId: pick('event_id', 'eid') ?? 'pw-event-1',
      email: pick('email', 'em') ?? 'pw-fixture@example.invalid',
      clientId: copyGa4 ? pick('cid', 'client_id') : undefined,
      copyGa4,
      pinterestEvent: url.searchParams.get('pinterest') || undefined,
      optIn: [OPT_IN_VALUE, OPT_IN_SELF_ONLY_VALUE].includes(url.searchParams.get(OPT_IN_PARAM) ?? ''),
      reporterOnly: url.searchParams.get(OPT_IN_PARAM) === OPT_IN_SELF_ONLY_VALUE,
      send: SEND_MODES.find((mode) => mode === url.searchParams.get('send')) ?? 'all',
    };
  }

  async function sendVendorCalls(fields: HitFields): Promise<void> {
    if (fields.send === 'none') {
      // Two silent hits log, whatever the number of hits, so a test can tell a line count from a hit count.
      if (silentLogged < SILENT_LOGGED_HITS) {
        silentLogged += 1;
        console.error(SILENT_DIAGNOSTIC_LINE);
        console.error(`${SILENT_FREE_TEXT} config=${FIXTURE_CONFIG} credential=${SILENT_CREDENTIAL_MARKER}`);
      }
      return;
    }
    if (fields.send === 'late' || fields.send === 'lateforward') {
      const until = Date.now() + LATE_FOR_MS;
      while (!closing && Date.now() < until) {
        if (fields.send === 'late') await viaProxy('POST', CUSTOM_URL, '{}').catch(() => undefined);
        await viaProxy('GET', `${DESTINATION_BASE}${DEFAULT_DESTINATION}`).catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, LATE_EVERY_MS));
      }
      return;
    }
    if (fields.send === 'custom') {
      console.error(`Calling ${CUSTOM_URL}`);
      await viaProxy('POST', CUSTOM_URL, '{}').catch((error: unknown) => {
        console.error(`Vendor call failed: ${error instanceof Error ? error.message : String(error)}`);
      });
      return;
    }
    const hashed = /^[0-9a-f]{64}$/.test(fields.email) ? fields.email : createHash('sha256').update(fields.email.trim().toLowerCase()).digest('hex');
    const capi = JSON.stringify({
      data: [
        {
          event_name: fields.eventName,
          event_time: 1_700_000_000,
          event_id: fields.eventId,
          action_source: 'website',
          user_data: { em: [hashed] },
        },
      ],
    });
    const ga4Body = `en=${encodeURIComponent(fields.eventName)}${fields.copyGa4 ? '' : `&ep.event_id=${encodeURIComponent(fields.eventId)}`}`;
    const callable = named ? destinations.filter((id) => loaded.has(id)) : destinations;
    for (const id of destinations) {
      if (callable.includes(id)) continue;
      console.error(DESTINATION_FAILURE_LINE);
      // Two hits log free text and a plain proxy credential beside the failure line, so the record and the reports have something to leak.
      if (failureTextLogged < SILENT_LOGGED_HITS) {
        failureTextLogged += 1;
        console.error(`${SILENT_FREE_TEXT} config=${FIXTURE_CONFIG} credential=${SILENT_CREDENTIAL_MARKER}`);
      }
    }
    const calls: Array<[string, string, string | undefined]> = [
      ...callable.map((id): [string, string, string | undefined] => ['POST', `https://www.google-analytics.com/g/collect?v=2&tid=${id}&cid=${encodeURIComponent(fields.clientId ?? 'pw-client.1')}&en=${encodeURIComponent(fields.eventName)}`, ga4Body]),
      ['GET', `https://www.googleadservices.com/pagead/conversion/000000001/?label=pw-label&oid=${encodeURIComponent(fields.eventId)}`, undefined],
      ['POST', 'https://graph.facebook.com/v21.0/100000000000001/events?access_token=pw-fixture-access-token', capi],
    ];
    for (const [method, url, body] of fields.send === 'ga4' ? calls.slice(0, callable.length) : calls) {
      console.error(`Calling ${url}`);
      await viaProxy(method, url, body).catch((error: unknown) => {
        console.error(`Vendor call failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    if (fields.pinterestEvent === undefined || fields.send === 'ga4') return;
    const pinterest = JSON.stringify({
      data: [
        {
          event_name: fields.pinterestEvent,
          action_source: 'web',
          event_time: 1_700_000_000,
          event_id: fields.eventId,
          event_source_url: 'https://shop.example.com/product',
          user_data: { em: [hashed] },
        },
      ],
    });
    console.error(`Calling ${PINTEREST_URL}`);
    await viaProxy('POST', PINTEREST_URL, pinterest, { 'content-type': 'application/json', authorization: `Bearer ${FIXTURE_PINTEREST_TOKEN}` }).catch((error: unknown) => {
      console.error(`Vendor call failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /**
   * Runs the template text in the same sandbox and permission check as the T110 unit tests, as the container does after its tags.
   * The event data holds the hit's event name and ID only. The report is sent through the proxy, as `sendHttpRequest` would.
   */
  async function runTemplate(fields: HitFields, requestHeaders: http.IncomingHttpHeaders): Promise<void> {
    const { sandboxedJs, permissions } = readTemplateSections(options.template ?? readServerTagReporterTemplate());
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(requestHeaders)) {
      const first = Array.isArray(value) ? value[0] : value;
      if (first !== undefined) headers[name.toLowerCase()] = first;
    }
    try {
      const run = runSandbox(sandboxedJs, permissions, {
        data: { nameKey: 'name' },
        headers,
        eventData: { event_name: fields.eventName, event_id: fields.eventId },
        clientName: REPORT_CLIENT,
        containerVersion: { containerId: REPORT_CONTAINER, version: 1 },
      });
      // The container calls the event callbacks after every tag of the event has run.
      const listed = fields.reporterOnly ? [REPORTER_ENTRY] : [...REPORT_TAGS, REPORTER_ENTRY];
      run.fireEvent(REPORT_CONTAINER, { tags: listed.map((tag) => ({ ...tag })) });
      await Promise.all(
        run.requests.map((request) => {
          const sendOptions = (request.options ?? {}) as { method?: string; headers?: Record<string, string> };
          return viaProxy(sendOptions.method ?? 'GET', request.url, request.body as string | undefined, sendOptions.headers).catch((error: unknown) => {
            console.error(`Report failed: ${error instanceof Error ? error.message : String(error)}`);
          });
        }),
      );
    } catch (error) {
      console.error(`Template refused: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function handleHit(fields: HitFields, requestHeaders: http.IncomingHttpHeaders): Promise<void> {
    await sendVendorCalls(fields);
    if (fields.optIn) await runTemplate(fields, requestHeaders);
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://stand-in.invalid');
    if (req.method === 'GET' && url.pathname === '/healthz') {
      res.writeHead(ready ? 200 : 503).end();
      return;
    }
    // Answers 202 to a marked POST /data, so a test can tell it from the 404 any other path gets.
    if (req.method === 'POST' && url.pathname === '/data' && url.searchParams.get('standin') === 'data') {
      req.resume();
      res.writeHead(202).end();
      return;
    }
    // A GTM diagnostic ping, which a container with no matching client answers with a 400.
    if (url.pathname === '/a') {
      req.resume();
      res.writeHead(400).end();
      return;
    }
    if (req.method !== 'POST' || !TRIGGER_PATHS.has(url.pathname)) {
      res.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rejectWith = Number(url.searchParams.get('reject'));
      if (Number.isInteger(rejectWith) && rejectWith >= 400 && rejectWith <= 599) {
        res.writeHead(rejectWith, { 'content-type': 'text/plain' }).end('rejected');
        return;
      }
      const answerAfter = url.searchParams.get('answer') === 'after';
      const answer = () => {
        if (!res.writableEnded) res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      };
      if (!answerAfter) answer();
      const asked = Number(url.searchParams.get('delayMs') ?? 0);
      const delay = Number.isFinite(asked) ? Math.min(Math.max(Math.trunc(asked), 0), MAX_DELAY_MS) : 0;
      const fields = fieldsOf(url, Buffer.concat(chunks).toString('utf8'));
      const timer = setTimeout(() => {
        timers.delete(timer);
        void track(handleHit(fields, req.headers).finally(answer));
      }, delay);
      timers.add(timer);
    });
  });

  return {
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(Number(env.PORT ?? 0), '127.0.0.1', () => {
          const address = server.address();
          resolve(typeof address === 'object' && address ? address.port : 0);
          if (env.NODE_EXTRA_CA_CERTS) {
            try {
              ca = readFileSync(env.NODE_EXTRA_CA_CERTS, 'utf8');
            } catch (error) {
              console.error(`The CA file could not be read: ${error instanceof Error ? error.message : String(error)}`);
            }
          }
          void track(startUp());
        });
      }),
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      const drained = (async () => {
        while (pending.size > 0) await Promise.allSettled([...pending]);
      })();
      let giveUp: NodeJS.Timeout | undefined;
      const patience = new Promise<void>((resolve) => {
        giveUp = setTimeout(resolve, CLOSE_WAIT_MS);
      });
      await Promise.race([drained, patience]);
      clearTimeout(giveUp);
      closing = true;
      for (const part of open) part.destroy();
      await drained;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

const entry = process.argv[1];
if (entry && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const standIn = createStandIn(process.env as StandInEnv);
  await standIn.listen();
  process.on('SIGTERM', () => void standIn.close().then(() => process.exit(0)));
}
