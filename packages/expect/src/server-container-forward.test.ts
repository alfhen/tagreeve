import { newId, type Hit, type Request, type Response, type Run } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { evaluate } from './evaluate.ts';
import { isGtmDiagnosticPing, serverContainerForward, serverContainerRejected } from './server-container-rejected.ts';
import { parseScenario } from './scenario.ts';

// Intent: docs/plan-0.16.0.md C160 (issue #1902): a Google load of the server container that did not succeed must warn,
// and a server mustNot that passed on no evidence because of it reads WARN. C160-6 holds for the ping rule.
const runId = newId('run');
const HOST = 'sgtm.example.com';
const NAME = 'builtin: serverContainerForward';
const NOTE_MESSAGE = 'cannot evaluate: a Google load of the server container failed';
const ok = { ok: 0, errorStatus: 0, failed: 0, unanswered: 0 };
const answers = (destination: Partial<typeof ok>, others: Partial<Record<'serverjs' | 'config', Partial<typeof ok>>> = {}) => ({
  serverjs: { ...ok, ...others.serverjs },
  config: { ...ok, ...others.config },
  destination: { ...ok, ...destination },
});

function req(url: string): Request {
  return { type: 'request', id: newId('request'), runId, stepId: null, t: 1, method: 'POST', url, resourceType: 'fetch', frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'stubbed' };
}
const res = (r: Request, status: number): Response => ({ type: 'response', id: newId('response'), requestId: r.id, status, setCookieNames: [] });

function run(passThroughAnswers: ReturnType<typeof answers> | undefined, extra: object = {}): Run {
  return {
    type: 'run', id: runId,
    serverContainer: { image: 'img', startedAt: 0, requests: 0, passThrough: { serverjs: 0, config: 0, destination: 0 }, ...(passThroughAnswers && { passThroughAnswers }), refused: 0, unlinked: 0, ...extra },
  } as Run;
}

const RULES = `
expect:
  mustNot:
    - { vendor: ga4, sentBy: server, params: { tid: G-PWTEST0002 } }
    - { vendor: google-ads, sentBy: server }
    - { sentBy: server, event: NeverSent }
    - { vendor: meta-capi, sentBy: server }
    - { vendor: ga4, sentBy: browser }
  must: []
`;
const scenario = parseScenario(`start: /\noptions: { serverHosts: [${HOST}] }${RULES}`);

/** A browser request the container answered, and one call it sent that a decoder read, so the silent check passes. */
function evaluateRun(record: Run) {
  const r = req(`https://${HOST}/g/collect?tid=G-PWTEST0001`);
  const call = req('https://api.pinterest.com/v5/ad_accounts/100000000000002/events');
  const hit: Hit = {
    type: 'hit', id: newId('hit'), runId, stepId: null, requestId: call.id, t: 1, vendor: 'pinterest-capi', event: 'checkout',
    consent: { analytics: 'unknown', ads: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} }, ids: {}, page: null,
    transport: 'POST', params: {}, fields: [], idFields: [], fieldsComplete: true,
  };
  return evaluate([record, r, res(r, 200), { ...call, captured: 'serverContainer', initiator: 'serverContainer' }, hit], scenario);
}
const forwardOf = (results: ReturnType<typeof evaluate>) => results.filter((x) => x.expectation === NAME);

describe('the message', () => {
  test('one error status of two destination loads', () => {
    expect(serverContainerForward(answers({ ok: 1, errorStatus: 1 }), false)).toEqual({
      pass: false,
      evidence: [],
      message: '1 of 2 destination loads the server container asked Google for did not succeed (error status: 1). A GA4 property whose destination did not load gets no calls.',
    });
  });

  test('one clause per class with a failure, no answer and still open read as words, and diagnostics add their sentence', () => {
    const message = serverContainerForward(answers({ ok: 1, failed: 1, unanswered: 1 }, { config: { errorStatus: 1 } }), true).message;
    expect(message).toBe(
      '1 of 1 config loads the server container asked Google for did not succeed (error status: 1). 2 of 3 destination loads the server container asked Google for did not succeed (no answer: 1, still open: 1). A GA4 property whose destination did not load gets no calls. The record keeps fixed diagnostic categories and counts.',
    );
  });

  test('a failure outside the destination class omits the property sentence', () => {
    expect(serverContainerForward(answers({ ok: 1 }, { serverjs: { failed: 1 } }), false).message).not.toContain('GA4 property');
  });

  test('all loads succeeded', () => {
    expect(serverContainerForward(answers({ ok: 2 }, { config: { ok: 1 } }), false)).toEqual({ pass: true, evidence: [], message: 'All 3 Google loads of the server container succeeded.' });
    expect(serverContainerForward(answers({ ok: 1 }), false).message).toBe('All 1 Google load of the server container succeeded.');
  });

  test('no load is a pass that says so', () => {
    expect(serverContainerForward(answers({}), false)).toMatchObject({ pass: true, message: 'The server container asked Google for no load.' });
  });
});

describe('as a result and on the rules', () => {
  const failing = () => run(answers({ ok: 1, errorStatus: 1 }));
  const mustNotOf = (results: ReturnType<typeof evaluate>, needle: string) => results.find((x) => x.expectation.startsWith('mustNot:') && x.expectation.includes(needle))!;

  test('the check warns by default', () => {
    expect(forwardOf(evaluateRun(failing()))).toEqual([expect.objectContaining({ pass: false, severity: 'warn' })]);
  });

  test('a passed server mustNot on ga4, google-ads or no vendor reads WARN with the note', () => {
    const results = evaluateRun(failing());
    for (const needle of ['"tid":"G-PWTEST0002"', '"vendor":"google-ads"', 'NeverSent']) {
      expect(mustNotOf(results, needle), needle).toMatchObject({ pass: false, severity: 'warn', note: 'serverContainerForward', message: NOTE_MESSAGE });
    }
  });

  test('a rule for another vendor and a browser rule keep their verdict', () => {
    const results = evaluateRun(failing());
    expect(mustNotOf(results, 'meta-capi')).toMatchObject({ pass: true });
    expect(mustNotOf(results, '"sentBy":"browser"')).toMatchObject({ pass: true });
  });

  test('a good record and a record from before 0.16.0 change nothing', () => {
    const good = evaluateRun(run(answers({ ok: 2 })));
    expect(forwardOf(good)).toEqual([expect.objectContaining({ pass: true })]);
    expect(good.every((x) => x.note !== 'serverContainerForward')).toBe(true);
    const old = evaluateRun(run(undefined));
    expect(forwardOf(old)).toEqual([]);
    expect(old.every((x) => x.note !== 'serverContainerForward')).toBe(true);
  });

  test('the rejected note comes first', () => {
    const bad = req(`https://${HOST}/g/collect?tid=G-PWTEST0001`);
    const bad2 = req(`https://${HOST}/g/collect?tid=G-PWTEST0001`);
    const results = evaluate([failing(), bad, res(bad, 500), bad2, res(bad2, 500)], scenario);
    expect(mustNotOf(results, '"tid":"G-PWTEST0002"').note).toBe('serverContainerRejected');
  });

  test('the check can be set to fail', () => {
    const strict = parseScenario(`start: /\noptions: { serverHosts: [${HOST}], builtins: { serverContainerForward: fail } }${RULES}`);
    const r = req(`https://${HOST}/g/collect?tid=G-PWTEST0001`);
    expect(forwardOf(evaluate([failing(), r, res(r, 200)], strict))[0]).toMatchObject({ pass: false, severity: 'fail' });
  });
});

describe('GTM diagnostic pings (C160-6)', () => {
  const ping = (path = '/a', id = 'GTM-PWTEST1') => req(`https://${HOST}${path}?id=${id}&v=3`);

  test('a ping is a request to a server host at /a with an id that starts with GTM-', () => {
    expect(isGtmDiagnosticPing(ping(), [HOST])).toBe(true);
    expect(isGtmDiagnosticPing(ping('/a', 'G-PWTEST0001'), [HOST])).toBe(false);
    expect(isGtmDiagnosticPing(ping('/a/b'), [HOST])).toBe(false);
    expect(isGtmDiagnosticPing(ping('/ab'), [HOST])).toBe(false);
    expect(isGtmDiagnosticPing(req('https://other.example.com/a?id=GTM-PWTEST1'), [HOST])).toBe(false);
  });

  test('under a host path prefix the path after the prefix is judged', () => {
    expect(isGtmDiagnosticPing(ping('/pwsgtm/a'), [`${HOST}/pwsgtm`])).toBe(true);
    expect(isGtmDiagnosticPing(ping('/pwsgtm/a'), [HOST])).toBe(false);
    expect(isGtmDiagnosticPing(ping('/a'), [`${HOST}/pwsgtm`])).toBe(false);
  });

  test('the rejected check leaves pings out of both counts and names how many', () => {
    const hits = Array.from({ length: 10 }, () => req(`https://${HOST}/g/collect?tid=G-PWTEST0001`));
    const pings = Array.from({ length: 13 }, () => ping());
    const requests = [...hits, ...pings];
    const responses = [...hits.map((r) => res(r, 200)), ...pings.map((r) => res(r, 400))];
    expect(serverContainerRejected(requests, responses, [HOST])).toEqual({
      pass: true,
      evidence: [],
      message: '0 of 10 requests to the server container were rejected (13 GTM diagnostic pings left out).',
    });
    const only = [ping(), ping()];
    expect(serverContainerRejected(only, only.map((r) => res(r, 400)), [HOST])).toEqual({
      pass: true,
      evidence: [],
      message: 'No requests to the server container to check (2 GTM diagnostic pings left out).',
    });
    expect(serverContainerRejected([...hits, ping()], [...hits.map((r) => res(r, 200)), res(requests[10]!, 400)], [HOST]).message).toContain('(1 GTM diagnostic ping left out)');
  });
});
