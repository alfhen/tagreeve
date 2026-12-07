import { spawnSync } from 'node:child_process';
import net from 'node:net';
import tls from 'node:tls';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { createRunCa } from '../../../packages/recorder/src/server-container/ca.ts';
import type { RunCa } from '../../../packages/recorder/src/server-container/ca.ts';
import { createRecordingProxy } from '../../../packages/recorder/src/server-container/proxy.ts';
import type { ProxyRequest, RecordingProxy } from '../../../packages/recorder/src/server-container/proxy.ts';
import { standInContainerPath } from './index.ts';
import { FIXTURE_AUTH, FIXTURE_CONFIG, OPT_IN_SELF_ONLY_VALUE, REPORTER_ENTRY, REPORT_TAGS, createStandIn } from './stand-in-container.ts';
import { readServerTagReporterTemplate, readTemplateSections } from '../../../packages/recorder/src/gtm-templates/tpl.ts';

let root: string;
let ca: RunCa;
let proxy: RecordingProxy;
let answered: ProxyRequest[];
let forwarded: ProxyRequest[];
let standIn: ReturnType<typeof createStandIn> | undefined;
let errorSpy: MockInstance<typeof console.error>;

beforeEach(async () => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), 'tagreeve-stand-in-test-'));
  ca = createRunCa(root);
  answered = [];
  forwarded = [];
  proxy = await createRecordingProxy({
    host: '127.0.0.1',
    port: 0,
    ca,
    handler: (req) => {
      answered.push(req);
      return { status: 200, body: '{"events_received":1}' };
    },
    forward: (req) => {
      forwarded.push(req);
      return { status: 200, body: '// fake' };
    },
  });
});

afterEach(async () => {
  await standIn?.close();
  standIn = undefined;
  errorSpy.mockRestore();
  await proxy.close();
  ca.close();
  rmSync(root, { recursive: true, force: true });
});

async function start(env: Partial<{ HTTP_PROXY: string; NODE_EXTRA_CA_CERTS: string }> = {}): Promise<string> {
  standIn = createStandIn({ HTTP_PROXY: `http://${proxy.username}:${proxy.credential}@127.0.0.1:${proxy.port}`, NODE_EXTRA_CA_CERTS: ca.certPath, PORT: '0', ...env });
  const port = await standIn.listen();
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100 && (await fetch(`${origin}/healthz`)).status !== 200; i++) await new Promise((r) => setTimeout(r, 20));
  return origin;
}

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
}

describe('the stand-in tee', () => {
  it('exits non-zero without NODE_EXTRA_CA_CERTS and writes nothing', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'tagreeve-tee-test-'));
    try {
      const env = { ...process.env };
      delete env.NODE_EXTRA_CA_CERTS;
      const tee = fileURLToPath(new URL('../../../e2e/stand-in-tee.ts', import.meta.url));
      const result = spawnSync(process.execPath, ['--experimental-transform-types', tee], { cwd, env, encoding: 'utf8', timeout: 20_000 });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('NODE_EXTRA_CA_CERTS is not set');
      expect(readdirSync(cwd)).toEqual([]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('stand-in container', () => {
  it('is an executable file', () => {
    expect(statSync(standInContainerPath).mode & 0o111).not.toBe(0);
  });

  it('fetches the container config and the destination file at start, through the forward list', async () => {
    await start();
    expect(forwarded.map((r) => new URL(r.url).pathname)).toEqual(['/server.js', '/s/gtag/destination']);
    expect(new URL(forwarded[0]!.url).searchParams.get('gtm_auth')).toBe('pw-fixture-auth');
    expect(answered).toEqual([]);
  });

  it.each(['/g/collect', '/pixel', '/capi'])('answers a POST to %s and then makes the three vendor calls', async (path) => {
    const origin = await start();
    const reply = await fetch(`${origin}${path}`, { method: 'POST', body: JSON.stringify({ event_name: 'Purchase', event_id: 'evt-77', email: 'Pw.Fixture@example.invalid' }) });
    expect(reply.status).toBe(200);
    await until(() => answered.length === 3);
    expect(answered.map((r) => `${r.method} ${new URL(r.url).host}${new URL(r.url).pathname}`)).toEqual([
      'POST www.google-analytics.com/g/collect',
      'GET www.googleadservices.com/pagead/conversion/000000001/',
      'POST graph.facebook.com/v21.0/100000000000001/events',
    ]);
    const capi = JSON.parse(answered[2]!.body.toString('utf8')) as { data: Array<{ event_name: string; event_id: string; user_data: { em: string[] } }> };
    expect(capi.data[0]!.event_name).toBe('Purchase');
    expect(capi.data[0]!.event_id).toBe('evt-77');
    expect(capi.data[0]!.user_data.em[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(answered[0]!.body.toString('utf8')).toContain('evt-77');
  });

  it('makes a fourth call, to the Pinterest Conversions API, only with pinterest=<event name>', async () => {
    const origin = await start();
    await fetch(`${origin}/capi?pinterest=add_to_cart&event_id=pw-pin-event-1&email=Pw.Fixture@example.invalid`, { method: 'POST', body: '' });
    await until(() => answered.length === 4);
    const call = answered[3]!;
    expect(`${call.method} ${new URL(call.url).host}${new URL(call.url).pathname}`).toBe('POST api.pinterest.com/v5/ad_accounts/100000000000002/events');
    expect(call.headers.authorization).toBe('Bearer pw-fixture-pinterest-token');
    const body = JSON.parse(call.body.toString('utf8')) as { data: Array<{ event_name: string; event_id: string; user_data: { em: string[] } }> };
    expect(body.data[0]!.event_name).toBe('add_to_cart');
    expect(body.data[0]!.event_id).toBe('pw-pin-event-1');
    expect(body.data[0]!.user_data.em[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('delays the vendor calls by delayMs after it has answered', async () => {
    const origin = await start();
    const started = Date.now();
    await fetch(`${origin}/capi?delayMs=400`, { method: 'POST', body: '{}' });
    expect(Date.now() - started).toBeLessThan(300);
    expect(answered).toEqual([]);
    await until(() => answered.length === 3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
  });

  it('ga4=copy puts the browser client ID and event name in the GA4 call and no event ID', async () => {
    const origin = await start();
    await fetch(`${origin}/g/collect?cid=pw-client-0001&en=Purchase&ga4=copy`, { method: 'POST', body: '' });
    await until(() => answered.length === 3);
    const ga4 = answered[0]!;
    expect(new URL(ga4.url).searchParams.get('cid')).toBe('pw-client-0001');
    expect(new URL(ga4.url).searchParams.get('en')).toBe('Purchase');
    expect(ga4.body.toString('utf8')).toBe('en=Purchase');
  });

  it('keeps the fixed client ID and the event ID without ga4=copy', async () => {
    const origin = await start();
    await fetch(`${origin}/g/collect?cid=pw-client-0001&en=Purchase`, { method: 'POST', body: '' });
    await until(() => answered.length === 3);
    expect(new URL(answered[0]!.url).searchParams.get('cid')).toBe('pw-client.1');
    expect(answered[0]!.body.toString('utf8')).toContain('ep.event_id=');
  });

  it('answer=after answers only when the vendor calls have finished', async () => {
    const origin = await start();
    await fetch(`${origin}/capi?answer=after`, { method: 'POST', body: '{}' });
    expect(answered).toHaveLength(3);
  });

  it('caps the delay at 5000 ms', async () => {
    const origin = await start();
    await fetch(`${origin}/capi?delayMs=900000`, { method: 'POST', body: '{}' });
    await new Promise((r) => setTimeout(r, 300));
    expect(answered).toEqual([]);
  });

  it('answers 404 to other paths', async () => {
    const origin = await start();
    expect((await fetch(`${origin}/data`, { method: 'POST', body: '{}' })).status).toBe(404);
  });

  it('honours only the upper-case proxy variable: with none it sends nothing anywhere', async () => {
    forwarded.length = 0;
    const origin = await start({ HTTP_PROXY: undefined });
    await fetch(`${origin}/capi`, { method: 'POST', body: '{}' });
    await new Promise((r) => setTimeout(r, 300));
    expect(forwarded).toEqual([]);
    expect(answered).toEqual([]);
  });

  it('rejects a certificate from another CA', async () => {
    const other = createRunCa(root);
    try {
      const origin = await start({ NODE_EXTRA_CA_CERTS: other.certPath });
      await fetch(`${origin}/capi`, { method: 'POST', body: '{}' });
      await new Promise((r) => setTimeout(r, 300));
      expect(answered).toEqual([]);
    } finally {
      other.close();
    }
  });

  it('logs what a careless container would: the config, the proxy URL, the auth URL and the access token URL', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => void lines.push(String(line)));
    try {
      const origin = await start();
      await fetch(`${origin}/capi`, { method: 'POST', body: '{}' });
      await until(() => answered.length === 3);
      const logged = lines.join('\n');
      expect(logged).toContain(FIXTURE_CONFIG);
      expect(logged).toContain(`gtm_auth=${FIXTURE_AUTH}`);
      expect(logged).toContain(`:${proxy.credential}@127.0.0.1:${proxy.port}`);
      expect(logged).toContain('access_token=pw-fixture-access-token');
    } finally {
      spy.mockRestore();
    }
  });

  it('reads the CA once at start: deleting the file later breaks nothing', async () => {
    const origin = await start();
    rmSync(ca.certPath);
    await fetch(`${origin}/capi`, { method: 'POST', body: '{}' });
    await until(() => answered.length === 3);
    expect(answered).toHaveLength(3);
  });

  it('close waits for a vendor call that is under way', async () => {
    const origin = await start();
    await fetch(`${origin}/capi`, { method: 'POST', body: '{}' });
    await until(() => answered.length >= 1);
    await standIn!.close();
    expect(answered).toHaveLength(3);
  });

  it('close drops vendor calls that are still waiting for their delay', async () => {
    const origin = await start();
    await fetch(`${origin}/capi?delayMs=300`, { method: 'POST', body: '{}' });
    await standIn!.close();
    await new Promise((r) => setTimeout(r, 450));
    expect(answered).toEqual([]);
  });

  describe('a proxy that accepts the connection and never answers', () => {
    let stalled: net.Server;
    let sockets: net.Socket[];
    let stalledPort: number;

    beforeEach(async () => {
      sockets = [];
      stalled = net.createServer((socket) => {
        sockets.push(socket);
        socket.on('error', () => {});
        socket.resume();
      });
      await new Promise<void>((resolve) => stalled.listen(0, '127.0.0.1', resolve));
      stalledPort = (stalled.address() as net.AddressInfo).port;
    });

    afterEach(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => stalled.close(() => resolve()));
    });

    function startStalled(socketTimeoutMs?: number): Promise<number> {
      standIn = createStandIn({ HTTP_PROXY: `http://u:p@127.0.0.1:${stalledPort}`, NODE_EXTRA_CA_CERTS: ca.certPath, PORT: '0' }, { socketTimeoutMs });
      return standIn.listen();
    }

    it('rejects each call after the socket timeout, so start-up finishes', async () => {
      const started = Date.now();
      const port = await startStalled(150);
      const origin = `http://127.0.0.1:${port}`;
      for (let i = 0; i < 100 && (await fetch(`${origin}/healthz`)).status !== 200; i++) await new Promise((r) => setTimeout(r, 20));
      expect(Date.now() - started).toBeGreaterThanOrEqual(250);
      expect(Date.now() - started).toBeLessThan(2000);
      const lines = errorSpy.mock.calls.map((call) => String(call[0]));
      expect(lines.filter((line) => line === 'Fetch failed: the proxy call timed out')).toHaveLength(2);
    });

    it('close gives up after 2 s and destroys the open sockets', async () => {
      await startStalled(60_000);
      await until(() => sockets.length === 1);
      expect(sockets).toHaveLength(1);
      const started = Date.now();
      await standIn!.close();
      const took = Date.now() - started;
      expect(took).toBeGreaterThanOrEqual(1900);
      expect(took).toBeLessThan(4000);
      await until(() => sockets[0]!.destroyed);
      expect(sockets[0]!.destroyed).toBe(true);
    });
  });

  describe('a proxy that cuts a response off after it started', () => {
    let cutter: net.Server;
    let cutPort: number;
    let started: number;
    let cutSockets: net.Socket[];

    beforeEach(async () => {
      started = 0;
      cutSockets = [];
      cutter = net.createServer((socket) => {
        cutSockets.push(socket);
        socket.on('error', () => {});
        socket.once('data', (data) => {
          const host = /^CONNECT ([^:\s]+):/.exec(data.toString('utf8'))?.[1] ?? 'localhost';
          socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
          const leaf = ca.leafFor(host);
          const secure = new tls.TLSSocket(socket, { isServer: true, key: leaf.keyPem, cert: leaf.certPem });
          secure.on('error', () => {});
          secure.once('data', () => {
            started++;
            secure.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\npartial');
          });
        });
      });
      await new Promise<void>((resolve) => cutter.listen(0, '127.0.0.1', resolve));
      cutPort = (cutter.address() as net.AddressInfo).port;
    });

    afterEach(async () => {
      for (const socket of cutSockets) socket.destroy();
      await new Promise<void>((resolve) => cutter.close(() => resolve()));
    });

    it('close settles within its limit, not at the socket timeout', async () => {
      standIn = createStandIn({ HTTP_PROXY: `http://u:p@127.0.0.1:${cutPort}`, NODE_EXTRA_CA_CERTS: ca.certPath, PORT: '0' }, { socketTimeoutMs: 60_000 });
      await standIn.listen();
      await until(() => started > 0);
      expect(started).toBeGreaterThan(0);
      const begun = Date.now();
      await standIn.close();
      expect(Date.now() - begun).toBeLessThan(4000);
    });
  });
});

describe('stand-in container running the server tag reporter template', () => {
  const REPORT_URL = 'https://collector.tagreeve.invalid/server-tag-report';
  const PLANT = 'pw-planted-event-0001';
  const OPT_IN = 'tagreport=server';
  let reportProxy: RecordingProxy;
  let vendorCalls: ProxyRequest[];
  let reports: ProxyRequest[];

  beforeEach(async () => {
    vendorCalls = [];
    reports = [];
    reportProxy = await createRecordingProxy({
      host: '127.0.0.1',
      port: 0,
      ca,
      handler: (req) => {
        vendorCalls.push(req);
        return { status: 200, body: '{"events_received":1}' };
      },
      forward: () => ({ status: 200, body: '// fake' }),
      report: (req) => reports.push(req),
    });
  });

  afterEach(async () => {
    await standIn?.close();
    standIn = undefined;
    await reportProxy.close();
  });

  async function startReporting(template?: string): Promise<string> {
    standIn = createStandIn(
      { HTTP_PROXY: `http://${reportProxy.username}:${reportProxy.credential}@127.0.0.1:${reportProxy.port}`, NODE_EXTRA_CA_CERTS: ca.certPath, PORT: '0' },
      template === undefined ? {} : { template },
    );
    const port = await standIn.listen();
    const origin = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100 && (await fetch(`${origin}/healthz`)).status !== 200; i++) await new Promise((r) => setTimeout(r, 20));
    return origin;
  }

  const hit = (origin: string, query: string, headers: Record<string, string>, eventId = 'evt-1') =>
    fetch(`${origin}/g/collect${query ? `?${query}` : ''}`, { method: 'POST', headers, body: JSON.stringify({ event_name: 'purchase', event_id: eventId }) });

  it('reports to the collector through the proxy for a request with the opt-in query and the marker header', async () => {
    const origin = await startReporting();
    expect(readTemplateSections(readServerTagReporterTemplate()).permissions.map((p) => p.id)).toContain('send_http');
    await hit(origin, OPT_IN, { 'x-tagreeve': '1' });
    await until(() => reports.length === 1 && vendorCalls.length === 3);
    expect(vendorCalls).toHaveLength(3);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.method).toBe('POST');
    expect(reports[0]!.url).toBe(REPORT_URL);
    const body = JSON.parse(reports[0]!.body.toString('utf8')) as { container: string; client: string; event: string; tags: Array<{ id: string; status: string }> };
    expect(body.container).toBe('GTM-PWTEST1');
    expect(body.client).not.toBe('');
    expect(body.event).toBe('purchase');
    expect(body.tags.some((t) => t.status === 'failure')).toBe(true);
    expect(body.tags.some((t) => t.status === 'success')).toBe(true);
  });

  const reportTags = (request: ProxyRequest) => (JSON.parse(request.body.toString('utf8')) as { tags: Array<{ id: string; name: string | null }> }).tags;

  it('lists the reporter itself in the event, and its report holds only tags 201 and 202', async () => {
    const unfiltered = readServerTagReporterTemplate().replace("mark !== '1' && mark !== 1", 'true');
    expect(unfiltered).not.toBe(readServerTagReporterTemplate());
    expect(REPORTER_ENTRY).toMatchObject({ name: 'Tagreeve reporter', tagreeveReporter: '1' });
    const raw = await startReporting(unfiltered);
    await hit(raw, OPT_IN, { 'x-tagreeve': '1' });
    await until(() => reports.length === 1);
    expect(reportTags(reports[0]!).map((t) => t.name)).toContain('Tagreeve reporter');
    await standIn?.close();
    standIn = undefined;
    reports.length = 0;

    const origin = await startReporting();
    await hit(origin, OPT_IN, { 'x-tagreeve': '1' });
    await until(() => reports.length === 1);
    expect(reports).toHaveLength(1);
    expect(reportTags(reports[0]!).map((t) => t.id)).toEqual(['201', '202']);
    expect(reportTags(reports[0]!).map((t) => t.id)).toEqual(REPORT_TAGS.map((t) => t.id));
    expect(reportTags(reports[0]!).some((t) => t.name === 'Tagreeve reporter')).toBe(false);
  });

  it('reports no tags for the event whose only tag is the reporter', async () => {
    const origin = await startReporting();
    await hit(origin, `tagreport=${OPT_IN_SELF_ONLY_VALUE}`, { 'x-tagreeve': '1' });
    await until(() => reports.length === 1);
    expect(reports).toHaveLength(1);
    expect(reportTags(reports[0]!)).toEqual([]);
  });

  it('sends no report for a request without the marker header, and still makes the vendor calls', async () => {
    const origin = await startReporting();
    const sent = await hit(origin, OPT_IN, {});
    expect(new URL(sent.url).search).toBe(`?${OPT_IN}`);
    await until(() => vendorCalls.length === 3);
    await new Promise((r) => setTimeout(r, 200));
    expect(vendorCalls).toHaveLength(3);
    expect(reports).toEqual([]);
  });

  it('sends no report for a request with the marker header and without the opt-in query value', async () => {
    const origin = await startReporting();
    const headers = { 'x-tagreeve': '1' };
    expect(headers['x-tagreeve']).toBe('1');
    await hit(origin, 'tagreport=off', headers);
    await hit(origin, '', headers);
    await until(() => vendorCalls.length === 6);
    await new Promise((r) => setTimeout(r, 200));
    expect(vendorCalls).toHaveLength(6);
    expect(reports).toEqual([]);
  });

  it('reads the event data into the template input and keeps it, the config and the consent state out of the report', async () => {
    const origin = await startReporting();
    const sent = await fetch(`${origin}/capi?${OPT_IN}`, { method: 'POST', headers: { 'x-tagreeve': '1' }, body: JSON.stringify({ event_name: 'purchase', event_id: PLANT }) });
    expect(sent.status).toBe(200);
    await until(() => reports.length === 1 && vendorCalls.length === 3);
    expect(vendorCalls.some((r) => r.url.includes(PLANT))).toBe(true);
    const text = reports[0]!.body.toString('utf8');
    for (const secret of [PLANT, FIXTURE_CONFIG, FIXTURE_AUTH]) expect(text).not.toContain(secret);
    const body = JSON.parse(text) as Record<string, unknown> & { tags: Array<Record<string, unknown>> };
    const allowed = new Set(['v', 'container', 'event', 'gtmUniqueEventId', 'version', 'client', 'tags']);
    expect(Object.keys(body).filter((key) => !allowed.has(key))).toEqual([]);
    for (const tag of body.tags) expect(Object.keys(tag).sort()).toEqual(['executionTime', 'id', 'name', 'status']);
  });

  it('refuses sendHttpRequest when the template does not declare send_http, and sends no report', async () => {
    const shipped = readServerTagReporterTemplate();
    const altered = shipped.replace(/\{\s*"instance": \{\s*"key": \{"publicId": "send_http"[\s\S]*?"isRequired": true\s*\},/, '');
    expect(readTemplateSections(shipped).permissions.map((p) => p.id)).toContain('send_http');
    expect(readTemplateSections(altered).permissions.map((p) => p.id)).not.toContain('send_http');
    const origin = await startReporting(altered);
    await hit(origin, OPT_IN, { 'x-tagreeve': '1' });
    await until(() => vendorCalls.length === 3);
    await until(() => errorSpy.mock.calls.some((call) => String(call[0]).startsWith('Template refused')));
    const refused = errorSpy.mock.calls.map((call) => String(call[0])).find((line) => line.startsWith('Template refused'));
    expect(refused).toContain('sendHttpRequest');
    expect(refused).toContain('not granted');
    expect(reports).toEqual([]);
  });

  it('refuses a template whose read_request permission does not grant header access, and sends no report', async () => {
    const shipped = readServerTagReporterTemplate();
    const altered = shipped.replace('{"key": "headersAllowed", "value": {"type": 8, "boolean": true}}', '{"key": "headersAllowed", "value": {"type": 8, "boolean": false}}');
    expect(altered).not.toBe(shipped);
    const origin = await startReporting(altered);
    await hit(origin, OPT_IN, { 'x-tagreeve': '1' });
    await until(() => vendorCalls.length === 3);
    await new Promise((r) => setTimeout(r, 500));
    expect(reports).toEqual([]);
    const lines = errorSpy.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.startsWith('Template refused'))).toBe(true);
  });
});
