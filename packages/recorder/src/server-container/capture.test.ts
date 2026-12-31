import { newId } from '@tagreeve/core';
import { describe, expect, test, vi } from 'vitest';
import { decodeRequest } from '@tagreeve/decoders';
import {
  captureServerContainerCall,
  createSessionTaps,
  createForward,
  MAX_QUIET_WAIT_MS,
  QUIET_MS,
  resolveUpstreamOrigin,
  serverContainerAnswer,
  waitForQuiet,
  type CaptureContext,
} from './capture.ts';
import type { ProxyRequest } from './proxy.ts';
import { parseTagReport, type ParsedTagReport } from '../tag-report.ts';

const TOKEN = 'pw-fixture-access-token';
const PROOF = 'pw-fixture-proof-value';
const runId = newId('run');
const stepId = newId('step');
const context: CaptureContext = { runId, stepId };

function call(over: Partial<Omit<ProxyRequest, 'body'>> & { body?: string } = {}): ProxyRequest {
  const { body, ...rest } = over;
  return {
    method: 'POST',
    url: 'https://graph.facebook.com/v21.0/100000000000001/events',
    headers: {},
    body: Buffer.from(body ?? ''),
    bodyComplete: true,
    receivedAt: 1500,
    ...rest,
  };
}

describe('redaction before the record exists', () => {
  test.each([
    ['access_token first in the query', `https://graph.facebook.com/v21.0/1/events?access_token=${TOKEN}&a=1`],
    ['access_token last in the query', `https://graph.facebook.com/v21.0/1/events?a=1&access_token=${TOKEN}`],
    ['appsecret_proof in the query', `https://graph.facebook.com/v21.0/1/events?appsecret_proof=${PROOF}&a=1`],
    ['both in the query', `https://graph.facebook.com/v21.0/1/events?access_token=${TOKEN}&appsecret_proof=${PROOF}`],
  ])('%s', (_name, url) => {
    const request = captureServerContainerCall(call({ url }), context);
    expect(request.url).not.toContain(TOKEN);
    expect(request.url).not.toContain(PROOF);
    expect(request.url).toContain('=[redacted]');
  });

  test.each([
    ['a form body, secret first', `access_token=${TOKEN}&appsecret_proof=${PROOF}&a=1`],
    ['a form body, secret last', `a=1&access_token=${TOKEN}`],
    ['a JSON body, secret first', `{"access_token":"${TOKEN}","appsecret_proof":"${PROOF}","data":[]}`],
    ['a JSON body, secret last', `{"data":[],"access_token": "${TOKEN}"}`],
    ['a JSON body with the secret before an array', `{"appsecret_proof":"${PROOF}","data":[{"a":1}],"access_token":"${TOKEN}"}`],
  ])('%s', (_name, body) => {
    const request = captureServerContainerCall(call({ body }), context);
    expect(request.postData).not.toContain(TOKEN);
    expect(request.postData).not.toContain(PROOF);
    expect(request.postData).toContain('[redacted]');
  });

  test('a JSON body stays valid JSON and keeps its other fields', () => {
    const request = captureServerContainerCall(call({ body: `{"access_token":"${TOKEN}","data":[{"event_name":"Purchase"}]}` }), context);
    expect(JSON.parse(request.postData!)).toEqual({ access_token: '[redacted]', data: [{ event_name: 'Purchase' }] });
  });

  test.each(['access-token', 'x-api-key', 'Authorization', 'Cookie'])('the %s header', (name) => {
    const request = captureServerContainerCall(call({ headers: { [name]: TOKEN, accept: 'application/json' } }), context);
    expect(request.headers[name]).toBe('[redacted]');
    expect(request.headers.accept).toBe('application/json');
    expect(JSON.stringify(request)).not.toContain(TOKEN);
  });

  test('the decoders read the redacted record, so no hit holds the secret', () => {
    const request = captureServerContainerCall(
      call({ url: `https://graph.facebook.com/v21.0/100000000000001/events?access_token=${TOKEN}`, body: JSON.stringify({ data: [{ event_name: 'Purchase', event_id: 'e-1' }] }) }),
      context,
    );
    const hits = decodeRequest(request);
    expect(hits.map((h) => h.vendor)).toEqual(['meta-capi']);
    expect(JSON.stringify(hits)).not.toContain(TOKEN);
  });

  test('an input without a secret is not changed', () => {
    const url = 'https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001';
    expect(captureServerContainerCall(call({ url, body: 'en=Purchase' }), context)).toMatchObject({ url, postData: 'en=Purchase' });
  });
});

describe('the rebuilt request', () => {
  test('has the fields a browser request has, with the proxy time and the container markers', () => {
    const request = captureServerContainerCall(call({ method: 'GET', url: 'https://www.googleadservices.com/pagead/conversion/1/?label=x', headers: { host: 'www.googleadservices.com', 'x-pw-multi': ['a', 'b'] } }), context);
    expect(request).toMatchObject({
      type: 'request',
      runId,
      t: 1500,
      method: 'GET',
      resourceType: 'fetch',
      frameUrl: null,
      initiator: 'serverContainer',
      outcome: 'stubbed',
      captured: 'serverContainer',
      postData: null,
      headers: { host: 'www.googleadservices.com', 'x-pw-multi': 'a, b' },
    });
  });

  test('t is the receive time of the proxy, on the clock of the recorder', () => {
    expect(captureServerContainerCall(call({ receivedAt: 123456 }), context).t).toBe(123456);
  });
});

describe('step of a call', () => {
  test('is the step the recorder named when the call arrived', () => {
    expect(captureServerContainerCall(call(), context).stepId).toBe(stepId);
  });

  test('is null before any step', () => {
    expect(captureServerContainerCall(call(), { runId, stepId: null }).stepId).toBeNull();
  });
});

describe('serverContainerAnswer', () => {
  test('answers the Conversions API like stub mode and everything else with 204', () => {
    expect(serverContainerAnswer({ url: 'https://graph.facebook.com/v21.0/1/events' }).status).toBe(200);
    expect(serverContainerAnswer({ url: 'https://www.google-analytics.com/g/collect' }).status).toBe(204);
  });

  test('answers the Pinterest Conversions API with a counted 200 body, and another Pinterest path with 204', () => {
    const answer = serverContainerAnswer({ url: 'https://api.pinterest.com/v5/ad_accounts/100000000000002/events' });
    expect(answer.status).toBe(200);
    const body = JSON.parse(Buffer.from(answer.body!).toString()) as { num_events_received: number; num_events_processed: number; events: unknown[] };
    expect(typeof body.num_events_received).toBe('number');
    expect(typeof body.num_events_processed).toBe('number');
    expect(Array.isArray(body.events)).toBe(true);
    expect(serverContainerAnswer({ url: 'https://api.pinterest.com/v5/ad_accounts/100000000000002/audiences' }).status).toBe(204);
  });
});

describe('resolveUpstreamOrigin', () => {
  const stand = '/bin/sh';
  const seam = { TAGREEVE_TEST_SERVER_CONTAINER_CMD: stand };

  test('is Google without the seam value', () => {
    expect(resolveUpstreamOrigin({}, ['127.0.0.1'])).toBe('https://www.googletagmanager.com');
    expect(resolveUpstreamOrigin({ TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: '' }, ['sgtm.example.com'])).toBe('https://www.googletagmanager.com');
  });

  test('takes a loopback http origin when the stand-in runs on loopback hosts', () => {
    expect(resolveUpstreamOrigin({ ...seam, TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: 'http://127.0.0.1:4010' }, ['127.0.0.1'])).toBe('http://127.0.0.1:4010');
  });

  test.each([
    ['without the stand-in command', {}, ['127.0.0.1'], 'http://127.0.0.1:4010'],
    ['with a hosted serverHosts host', seam, ['sgtm.example.com'], 'http://127.0.0.1:4010'],
    ['for a non-loopback host', seam, ['127.0.0.1'], 'http://upstream-secret.example.com'],
    ['for https', seam, ['127.0.0.1'], 'https://127.0.0.1:4010'],
    ['with a path', seam, ['127.0.0.1'], 'http://127.0.0.1:4010/x'],
    ['with credentials', seam, ['127.0.0.1'], 'http://user:pass@127.0.0.1:4010'],
    ['that is not a URL', seam, ['127.0.0.1'], 'not-a-url-secret'],
  ])('is refused %s, and the message holds no value', (_name, extra, hosts, value) => {
    let message = '';
    try {
      resolveUpstreamOrigin({ ...extra, TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: value }, hosts);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('is not usable');
    expect(message).not.toContain('secret');
    expect(message).not.toContain('4010');
  });
});

describe('createForward', () => {
  const matched = (url: string): ProxyRequest => ({ method: 'GET', url, headers: { cookie: 'pw-cookie', 'x-secret': 'pw-header' }, body: Buffer.alloc(0), bodyComplete: true, receivedAt: 1 });

  test('takes only the path and query from the matched request and uses the given origin', async () => {
    const doFetch = vi.fn(async () => new Response('file', { status: 200, headers: { 'content-type': 'text/javascript', 'set-cookie': 'a=b', 'content-encoding': 'gzip' } }));
    const answer = await createForward('http://127.0.0.1:4010', doFetch as unknown as typeof fetch)(matched('https://www.googletagmanager.com/server.js?id=GTM-PWTEST1'));
    const [target, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(target).toBe('http://127.0.0.1:4010/server.js?id=GTM-PWTEST1');
    expect(init.method).toBe('GET');
    expect(JSON.stringify(init.headers)).not.toContain('pw-');
    expect(answer.status).toBe(200);
    expect(answer.headers).toEqual({ 'content-type': 'text/javascript' });
    expect(Buffer.from(answer.body as Uint8Array).toString()).toBe('file');
  });

  test('builds the Google origin from a constant, not from the request host', async () => {
    const doFetch = vi.fn(async () => new Response('x'));
    await createForward('https://www.googletagmanager.com', doFetch as unknown as typeof fetch)(matched('https://www.googletagmanager.com/s/gtag/destination?id=G-1'));
    expect((doFetch.mock.calls[0] as unknown as [string])[0]).toBe('https://www.googletagmanager.com/s/gtag/destination?id=G-1');
  });
});

describe('createForward and the session signal', () => {
  const matched = (url: string): ProxyRequest => ({ method: 'GET', url, headers: {}, body: Buffer.alloc(0), bodyComplete: true, receivedAt: 1 });

  // Intent: docs/plan-0.16.0.md C160-2: a held Google answer must not keep the CLI open until the 30 s limit.
  test('a held answer ends when the session signal aborts, long before the forward limit', async () => {
    const doFetch = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
    const stop = new AbortController();
    const held = createForward('http://127.0.0.1:4010', doFetch as unknown as typeof fetch, stop.signal)(matched('https://www.googletagmanager.com/s/gtag/destination?id=G-1'));
    const outcome = held.then(() => 'answered', () => 'ended');
    stop.abort();
    expect(await outcome).toBe('ended');
  });
});

describe('waitForQuiet', () => {
  function clock() {
    let now = 0;
    return { now: () => now, sleep: async (ms: number) => void (now += ms) };
  }

  test('waits one quiet period when no call arrives', async () => {
    const c = clock();
    await waitForQuiet(() => 0, c);
    expect(c.now()).toBe(QUIET_MS);
  });

  test('a call during the wait restarts the quiet period', async () => {
    const c = clock();
    await waitForQuiet(() => (c.now() >= 500 ? 500 : 0), c);
    expect(c.now()).toBe(500 + QUIET_MS);
  });

  test('stops at the maximum while calls keep coming', async () => {
    const c = clock();
    await waitForQuiet(() => c.now(), c);
    expect(c.now()).toBe(MAX_QUIET_WAIT_MS);
  });
});

describe('secretsRedacted', () => {
  const capture = (over: Parameters<typeof call>[0]) => captureServerContainerCall(call(over), context);
  const q2 = {
    url: `https://graph.facebook.com/v21.0/1/events?access_token=${TOKEN}`,
    body: `{"appsecret_proof":"${PROOF}","access_token":"${TOKEN}","data":[]}`,
  };

  test('names from the query and a JSON body are merged, sorted, once each', () => {
    expect(capture(q2).secretsRedacted).toEqual(['access_token', 'appsecret_proof']);
  });

  test('an x-api-key header alone', () => {
    const request = capture({ headers: { 'x-api-key': TOKEN, accept: 'application/json' } });
    expect(request.secretsRedacted).toEqual(['x-api-key']);
    expect(request.headers['x-api-key']).toBe('[redacted]');
  });

  test('an Authorization header alone', () => {
    const request = capture({ headers: { Authorization: TOKEN, accept: 'application/json' } });
    expect(request.headers.Authorization).toBe('[redacted]');
    expect(request.headers.accept).toBe('application/json');
    expect(request.secretsRedacted).toEqual(['authorization']);
    expect(JSON.stringify(request)).not.toContain(TOKEN);
  });

  test('names are lower-case whatever case the call used', () => {
    const upper = capture({ url: `https://graph.facebook.com/v21.0/1/events?ACCESS_TOKEN=${TOKEN}` });
    expect(upper.secretsRedacted).toEqual(['access_token']);
    expect(upper.url).toContain('[redacted]');
    expect(upper.url).not.toContain(TOKEN);
    const mixed = capture({
      url: `https://graph.facebook.com/v21.0/1/events?appsecret_proof=${PROOF}`,
      headers: { 'X-API-KEY': TOKEN, Cookie: TOKEN },
    });
    expect(mixed.secretsRedacted).toEqual(['appsecret_proof', 'cookie', 'x-api-key']);
  });

  test.each(['AUTHORIZATION', 'Proxy-Authorization', 'COOKIE', 'Set-Cookie', 'Access-Token', 'X-Api-Key'])('header %s', (name) => {
    const request = capture({ headers: { [name]: TOKEN } });
    expect(request.secretsRedacted).toEqual([name.toLowerCase()]);
    expect(request.headers[name]).toBe('[redacted]');
  });

  test('a call with other names has no key and nothing is replaced', () => {
    const request = capture({
      url: `https://graph.facebook.com/v21.0/1/events?token=${TOKEN}`,
      body: `{"proof":"${PROOF}","token":"${TOKEN}","data":[]}`,
      headers: { 'x-api-token': TOKEN },
    });
    expect(request.url).toContain(`token=${TOKEN}`);
    expect(request.postData).toContain(TOKEN);
    expect(request.postData).toContain(PROOF);
    expect(request.headers['x-api-token']).toBe(TOKEN);
    expect('secretsRedacted' in request).toBe(false);
  });

  test('a name inside a string value of a body is not marked', () => {
    const request = capture({ body: `{"event_source_url":"https://shop.example/p?access_token=${TOKEN}","data":[]}` });
    expect('secretsRedacted' in request).toBe(false);
  });

  test('a GA4 call has no key', () => {
    const request = capture({ url: 'https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001', body: 'en=Purchase' });
    expect('secretsRedacted' in request).toBe(false);
  });

  test('no value reaches the record and redacted stays unset', () => {
    const input = { ...q2, headers: { 'x-api-key': TOKEN } };
    expect(input.url).toContain(TOKEN);
    expect(input.body).toContain(PROOF);
    const request = capture(input);
    const text = JSON.stringify(request);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(PROOF);
    const allowed = ['access_token', 'appsecret_proof', 'authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'access-token', 'x-api-key'];
    for (const name of request.secretsRedacted ?? []) expect(allowed).toContain(name);
    expect(request.redacted).toBeUndefined();
  });
});

describe('the session taps', () => {
  const REPORT = 'https://collector.tagreeve.invalid/server-tag-report';
  const body = JSON.stringify({ v: 1, container: 'GTM-PWTEST1', event: 'purchase', client: 'GA4 (App)', tags: [{ id: '11', status: 'success' }] });
  const setup = () => {
    const captured: Array<[unknown, unknown]> = [];
    const reports: ParsedTagReport[] = [];
    const taps = createSessionTaps({ runId, currentStepId: () => stepId, onCapture: (a, b) => captured.push([a, b]), onReport: (p) => reports.push(p) });
    return { taps, captured, reports };
  };

  test('a valid report is passed to the report callback and makes no request record', () => {
    const { taps, captured, reports } = setup();
    expect(parseTagReport(JSON.parse(body), 'server', { runId, t: 1, stepId }).ok).toBe(true);
    taps.report(call({ url: REPORT, body }));
    expect(reports).toHaveLength(1);
    expect(reports[0]?.ok && reports[0].report).toMatchObject({ side: 'server', container: 'GTM-PWTEST1', client: 'GA4 (App)', t: 1500, stepId });
    expect(captured).toHaveLength(0);
    expect(taps.captured()).toBe(0);
  });

  test('a report is not a container call: lastCallAt and captured keep their values', () => {
    const { taps } = setup();
    taps.handler(call());
    const before = [taps.lastCallAt(), taps.captured()];
    expect(before[1]).toBe(1);
    taps.report(call({ url: REPORT, body }));
    expect([taps.lastCallAt(), taps.captured()]).toEqual(before);
  });

  test('a report after stopRecording is not passed on', () => {
    const { taps, reports } = setup();
    taps.report(call({ url: REPORT, body }));
    taps.stopRecording();
    taps.report(call({ url: REPORT, body }));
    expect(reports).toHaveLength(1);
  });

  test('a call after stopRecording is answered, records nothing and counts late until the container stops', () => {
    const { taps, captured } = setup();
    taps.handler(call());
    expect(taps.unrecorded()).toEqual({ late: 0, incomplete: 0 });
    taps.stopRecording();
    expect(taps.handler(call()).status).toBe(200);
    expect(captured).toHaveLength(1);
    expect(taps.captured()).toBe(1);
    expect(taps.unrecorded()).toEqual({ late: 1, incomplete: 0 });
    taps.stopCountingLate();
    taps.handler(call());
    expect(taps.unrecorded()).toEqual({ late: 1, incomplete: 0 });
  });

  test('a request cut off counts incomplete, but not once the session has begun to stop', () => {
    const { taps } = setup();
    taps.incomplete();
    taps.stopCountingIncomplete();
    taps.incomplete();
    expect(taps.unrecorded()).toEqual({ late: 0, incomplete: 1 });
  });

  test('an incomplete body is an invalid report', () => {
    const { taps, reports, captured } = setup();
    taps.report(call({ url: REPORT, body, bodyComplete: false }));
    expect(reports[0]?.ok).toBe(false);
    expect(captured).toHaveLength(0);
  });

  test.each([
    ['another path', 'https://collector.tagreeve.invalid/other'],
    ['another host', 'https://collector.tagreeve.example/server-tag-report'],
  ])('the handler records a call to %s as a container call', (_n, url) => {
    const { taps, captured, reports } = setup();
    expect(parseTagReport(JSON.parse(body), 'server', { runId, t: 1, stepId }).ok).toBe(true);
    taps.handler(call({ url, body }));
    expect(captured).toHaveLength(1);
    expect(captured[0]?.[0]).toMatchObject({ captured: 'serverContainer', url });
    expect(reports).toHaveLength(0);
  });
});
