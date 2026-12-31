import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCollectorRequest } from './collector.ts';
import { buildFlags } from './flags.ts';
import { runSandbox } from './gtm-templates/sandbox.test-helper.ts';
import { readTemplateSections } from './gtm-templates/tpl.ts';
import { createSessionTaps } from './server-container/capture.ts';
import { MARKER_HEADER, MARKER_VALUE } from './server-container/marker.ts';
import type { ProxyRequest } from './server-container/proxy.ts';
import { parseTagReport } from './tag-report.ts';

const startSession = vi.fn();
vi.mock('./server-container/capture.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./server-container/capture.ts')>()),
  startServerContainerSession: (...args: unknown[]) => startSession(...args),
}));

const { Recorder } = await import('./recorder.ts');

const PLANT = 'PWPLANT-7731';
const PLANT_EMAIL = 'pw-fake@example.test';
const REPORT_URL = 'https://collector.tagreeve.invalid/server-tag-report';
const SERVER_HOST = 'sgtm.example.com';

type Internals = {
  startContainer(): Promise<void>;
  handleRoute(route: unknown): Promise<void>;
  tagReports: Array<{ side: string; client?: string }>;
  collectorReports: Array<{ type: string; error?: string; body?: string }>;
  extraRequests: unknown[];
  requests: Map<unknown, { headers: Record<string, string> }>;
  recordServerReport(parsed: unknown): void;
  storeReport(parsed: unknown, body: string, t: number): void;
  runId: never;
  session?: unknown;
  run: { containerVersions: Record<string, string> };
};

function recorder(options: Record<string, unknown>): Internals {
  const Ctor = Recorder as unknown as new (...args: unknown[]) => Internals;
  const r = new Ctor(options, { version: () => '1' }, { pages: () => [] });
  r.run = { containerVersions: {} };
  return r;
}

let servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
  servers = [];
  startSession.mockReset();
  vi.restoreAllMocks();
});

async function container(): Promise<{ origin: string; headers: http.IncomingHttpHeaders[] }> {
  const headers: http.IncomingHttpHeaders[] = [];
  const server = http.createServer((req, res) => {
    headers.push(req.headers);
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, headers };
}

function fakeRoute(url: string, headers: Record<string, string>) {
  const request = {
    url: () => url,
    method: () => 'GET',
    resourceType: () => 'fetch',
    headers: () => headers,
    allHeaders: async () => ({ host: SERVER_HOST, ...headers }),
    postData: () => null,
    postDataBuffer: () => null,
    frame: () => {
      throw new Error('no frame');
    },
    isNavigationRequest: () => false,
    redirectedFrom: () => null,
    redirectedTo: () => null,
    serviceWorker: () => null,
    failure: () => null,
  };
  return { request: () => request, fulfill: vi.fn(async () => undefined), abort: vi.fn(async () => undefined), continue: vi.fn(async () => undefined), fetch: vi.fn() };
}

describe('the marker header', () => {
  it('(a) is added when the browser sent none, and is not in the recorded request', async () => {
    const c = await container();
    const r = recorder({ networkMode: 'server', serverHosts: [SERVER_HOST] });
    r.session = { origin: c.origin };
    const sent = { accept: '*/*' };
    expect(MARKER_HEADER in sent).toBe(false);
    const route = fakeRoute(`https://${SERVER_HOST}/g/collect?v=2`, sent);
    await r.handleRoute(route);
    expect(c.headers).toHaveLength(1);
    expect(c.headers[0]?.[MARKER_HEADER]).toBe(MARKER_VALUE);
    const recorded = r.requests.get(route.request());
    expect(recorded).toBeDefined();
    expect(recorded?.headers).not.toHaveProperty(MARKER_HEADER);
  });

  it('(b) replaces a value the browser sent', async () => {
    const c = await container();
    const r = recorder({ networkMode: 'server', serverHosts: [SERVER_HOST] });
    r.session = { origin: c.origin };
    const sent = { accept: '*/*', [MARKER_HEADER]: '0' };
    expect(sent[MARKER_HEADER]).toBe('0');
    await r.handleRoute(fakeRoute(`https://${SERVER_HOST}/g/collect?v=2`, sent));
    expect(c.headers[0]?.[MARKER_HEADER]).toBe(MARKER_VALUE);
  });

  it('(c) is not sent when the request is not routed to a container', async () => {
    const c = await container();
    const r = recorder({ networkMode: 'stub' });
    expect(r.session).toBeUndefined();
    const route = fakeRoute('https://www.google-analytics.com/g/collect?v=2', { accept: '*/*' });
    await r.handleRoute(route);
    expect(c.headers).toHaveLength(0);
    const calls = [...route.fulfill.mock.calls, ...route.continue.mock.calls, ...route.fetch.mock.calls, ...route.abort.mock.calls];
    expect(calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(calls)).not.toContain(MARKER_HEADER);
  });
});

const template = readTemplateSections(readFileSync(new URL('./gtm-templates/server-tag-reporter.tpl', import.meta.url), 'utf8'));

function tapsFor(r: Internals, onCapture: (...args: unknown[]) => void = () => undefined) {
  return createSessionTaps({ runId: r.runId, currentStepId: () => null, onCapture, onReport: (parsed) => r.recordServerReport(parsed) });
}

function post(body: string, over: Partial<ProxyRequest> = {}): ProxyRequest {
  return { method: 'POST', url: REPORT_URL, headers: {}, body: Buffer.from(body), bodyComplete: true, receivedAt: 1500, ...over };
}

describe('a server report stored by the recorder', () => {
  it('stores the report the shipped template sends', () => {
    const run = runSandbox(template.sandboxedJs, template.permissions, {
      data: { nameKey: 'name' },
      headers: { [MARKER_HEADER]: MARKER_VALUE },
      eventData: { event_name: 'purchase' },
      containerVersion: { containerId: 'GTM-PWTEST1', version: '3' },
      clientName: 'GA4 (App)',
    });
    run.fireEvent('GTM-PWTEST1', { tags: [{ id: '11', status: 'success', executionTime: 4, name: 'GA4' }] });
    const r = recorder({ networkMode: 'server', serverHosts: [SERVER_HOST] });
    const taps = tapsFor(r);
    taps.report(post(String(run.requests[0]?.body)));
    expect(r.tagReports).toHaveLength(1);
    expect(r.tagReports[0]).toMatchObject({ side: 'server', container: 'GTM-PWTEST1', client: 'GA4 (App)', event: 'purchase' });
    expect(r.run.containerVersions['GTM-PWTEST1']).toBe('3');
    expect(taps.captured()).toBe(0);
    expect(taps.lastCallAt()).toBe(0);
  });

  it('keeps a planted value out of every stored record and output, valid or not', () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const spies = (['log', 'error', 'warn'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    for (const id of ['GTM-PWTEST1', 'not-a-container']) {
      const r = recorder({ networkMode: 'server', serverHosts: [SERVER_HOST] });
      const body = JSON.stringify({
        v: 1,
        container: id,
        event: 'purchase',
        client: 'GA4 (App)',
        tags: [],
        eventData: { email: PLANT_EMAIL },
        consent: { ad_storage: 'granted' },
        note: PLANT,
      });
      expect(body).toContain(PLANT);
      expect(body).toContain(PLANT_EMAIL);
      tapsFor(r).report(post(body));
      const stored = JSON.stringify({ t: r.tagReports, c: r.collectorReports, x: r.extraRequests });
      expect(stored).not.toContain(PLANT);
      expect(stored).not.toContain(PLANT_EMAIL);
      expect(stored).not.toContain('consent');
      expect(r.tagReports.length + r.collectorReports.length).toBe(1);
    }
    const output = JSON.stringify([out.mock.calls, err.mock.calls, ...spies.map((s) => s.mock.calls)]);
    expect(output).not.toContain(PLANT);
    expect(output).not.toContain(PLANT_EMAIL);
  });

  const valid = { v: 1, container: 'GTM-PWTEST1', event: 'purchase', client: 'GA4 (App)', tags: [] as unknown[] };
  const json = (over: object) => post(JSON.stringify({ ...valid, ...over }));
  it.each([
    ['a GET', 'tagReport:method', () => post(JSON.stringify(valid), { method: 'GET' }), (c: ProxyRequest) => expect(c.method).toBe('GET')],
    ['a body that is not JSON', 'tagReport:json', () => post('not json {'), (c: ProxyRequest) => expect(() => JSON.parse(c.body.toString())).toThrow()],
    ['a bad container', 'tagReport:container', () => json({ container: 'not-a-container' }), (c: ProxyRequest) => expect(JSON.parse(c.body.toString()).container).toBe('not-a-container')],
    ['a client that is a number', 'tagReport:client', () => json({ client: 7 }), (c: ProxyRequest) => expect(typeof JSON.parse(c.body.toString()).client).toBe('number')],
    ['a client of 257 characters', 'tagReport:client', () => json({ client: 'c'.repeat(257) }), (c: ProxyRequest) => expect(JSON.parse(c.body.toString()).client).toHaveLength(257)],
  ])('keeps %s as one invalid report, never as a request', (_n, field, make, assertInput) => {
    const call = make();
    assertInput(call);
    const r = recorder({ networkMode: 'server', serverHosts: [SERVER_HOST] });
    const onCapture = vi.fn((req: unknown) => {
      r.extraRequests.push(req);
    });
    const taps = tapsFor(r, onCapture);
    taps.report(call);
    expect(r.collectorReports).toHaveLength(1);
    expect(r.collectorReports[0]).toMatchObject({ type: 'invalidReport', body: '' });
    expect(r.collectorReports[0]?.error).toContain(field);
    expect(r.tagReports).toHaveLength(0);
    expect(onCapture).not.toHaveBeenCalled();
    expect(taps.captured()).toBe(0);
    expect(r.extraRequests).toHaveLength(0);
    const flags = buildFlags({ runId: r.runId, networkMode: 'server', siteUrl: 'https://shop.example.test/', requests: r.extraRequests as never[], hits: [], routedRequestIds: new Set() });
    expect(flags.filter((f) => f.kind === 'unknownDestination' && JSON.stringify(f).includes('collector.tagreeve.invalid'))).toHaveLength(0);
  });

  it('is lost after recording stops', () => {
    const r = recorder({ networkMode: 'server', serverHosts: [SERVER_HOST] });
    const taps = tapsFor(r);
    const body = JSON.stringify({ v: 1, container: 'GTM-PWTEST1', event: 'e', client: null, tags: [] });
    taps.report(post(body));
    expect(r.tagReports).toHaveLength(1);
    expect('client' in (r.tagReports[0] ?? {})).toBe(false);
    taps.stopRecording();
    taps.report(post(body));
    expect(r.tagReports).toHaveLength(1);
  });
});

describe('a run without a server container', () => {
  it('keeps a page POST of a server report body as a collector-side invalid report', async () => {
    const options = { networkMode: 'stub' as const };
    expect('serverContainer' in options).toBe(false);
    const r = recorder(options);
    await r.startContainer();
    expect(startSession).not.toHaveBeenCalled();
    const body = JSON.stringify({ v: 1, container: 'GTM-PWTEST1', event: 'purchase', client: 'GA4 (App)', tags: [{ id: '11', status: 'success' }] });
    const ctx = { runId: r.runId, t: 1, stepId: null };
    expect(parseTagReport(JSON.parse(body), 'server', ctx).ok).toBe(true);
    const { parsed, body: kept } = parseCollectorRequest('POST', REPORT_URL, body);
    r.storeReport(parsed, kept, 1);
    expect(r.tagReports.filter((t) => t.side === 'server')).toHaveLength(0);
    expect(r.collectorReports).toHaveLength(1);
    expect(r.collectorReports[0]).toMatchObject({ type: 'invalidReport' });
    expect(r.collectorReports[0]?.error).toContain('source');
  });
});

describe('a read-only write whose frame is lost while its headers are read', () => {
  it('is aborted and recorded as a block, never handed to the browser', async () => {
    const r = recorder({ networkMode: 'stub', readOnly: true, readOnlyAllow: ['/read-only/allowed'], site: 'http://shop.example.test' });
    let frameUrl: string | null = 'http://shop.example.test/page';
    const url = 'http://shop.example.test/read-only/allowed';
    const request = {
      url: () => url,
      method: () => 'POST',
      resourceType: () => 'fetch',
      headers: () => ({}),
      allHeaders: async () => {
        frameUrl = null;
        return { origin: 'http://shop.example.test' };
      },
      postData: () => 'x',
      postDataBuffer: () => Buffer.from('x'),
      frame: () => {
        if (frameUrl === null) throw new Error('frame is gone');
        return { url: () => frameUrl, parentFrame: () => null };
      },
      isNavigationRequest: () => false,
      redirectedFrom: () => null,
      redirectedTo: () => null,
      serviceWorker: () => null,
      failure: () => null,
    };
    const route = { request: () => request, fulfill: vi.fn(), abort: vi.fn(async () => undefined), continue: vi.fn(), fetch: vi.fn() };
    await r.handleRoute(route);
    expect(route.abort).toHaveBeenCalledTimes(1);
    expect(route.continue).not.toHaveBeenCalled();
    expect(route.fetch).not.toHaveBeenCalled();
    expect(route.fulfill).not.toHaveBeenCalled();
    expect((r as unknown as { takeReadOnlyFailure(): string | undefined }).takeReadOnlyFailure()).toContain('read-only mode blocked POST shop.example.test/read-only/allowed');
  });
});

describe('where a read-only run decides to send an allowed write', () => {
  function allowedRoute(headers: Record<string, string>) {
    const url = 'http://shop.example.test/read-only/allowed';
    const request = {
      url: () => url,
      method: () => 'POST',
      resourceType: () => 'fetch',
      headers: () => ({}),
      allHeaders: async () => headers,
      postData: () => 'x',
      postDataBuffer: () => Buffer.from('x'),
      frame: () => ({ url: () => 'http://shop.example.test/page', parentFrame: () => null }),
      isNavigationRequest: () => false,
      redirectedFrom: () => null,
      redirectedTo: () => null,
      serviceWorker: () => null,
      failure: () => null,
    };
    const response = { status: () => 200, headers: () => ({}), headersArray: () => [], body: async () => Buffer.from('ok'), url: () => url };
    return { request: () => request, fulfill: vi.fn(async () => undefined), abort: vi.fn(async () => undefined), continue: vi.fn(), fetch: vi.fn(async () => response) };
  }
  const readOnlyRecorder = () => recorder({ networkMode: 'stub', readOnly: true, readOnlyAllow: ['/read-only/allowed'], site: 'http://shop.example.test' });

  it('sends a request whose Origin is null when the browser says it is same-origin', async () => {
    const route = allowedRoute({ origin: 'null', 'sec-fetch-site': 'same-origin' });
    await readOnlyRecorder().handleRoute(route);
    expect(route.fetch).toHaveBeenCalledTimes(1);
    expect(route.abort).not.toHaveBeenCalled();
  });

  it('blocks a request whose Origin is null and which the browser says is cross-site', async () => {
    const route = allowedRoute({ origin: 'null', 'sec-fetch-site': 'cross-site' });
    await readOnlyRecorder().handleRoute(route);
    expect(route.fetch).not.toHaveBeenCalled();
    expect(route.abort).toHaveBeenCalledTimes(1);
  });
});
