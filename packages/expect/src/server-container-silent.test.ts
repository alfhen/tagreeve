import { fileURLToPath } from 'node:url';
import { newId, readRun, type Hit, type Request, type Response, type Run, type TagreeveRecord } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { evaluate } from './evaluate.ts';
import { parseScenario } from './scenario.ts';

// Intent: 0.14.2 field test (#1879): a container answered every browser request, sent no vendor call, and the
// server-side mustNot rules passed on no evidence. docs/plan-0.15.0.md, S150-1 to S150-5.
const runId = newId('run');
const HOST = 'sgtm.example.com';
const NAME = 'builtin: serverContainerSilent';
const MESSAGE = 'cannot evaluate: the server container sent no vendor call';

function req(over: Partial<Request> = {}): Request {
  return {
    type: 'request', id: newId('request'), runId, stepId: null, t: 1, method: 'POST', url: `https://${HOST}/g/collect?tid=G-PWTEST0001`,
    resourceType: 'fetch', frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'stubbed', ...over,
  };
}

const res = (r: Request, status: number): Response => ({ type: 'response', id: newId('response'), requestId: r.id, status, setCookieNames: [] });

function run(over: Partial<Run> = {}): Run {
  return { type: 'run', id: runId, serverContainer: { image: 'img', startedAt: 0, requests: 0, passThrough: { serverjs: 0, config: 0, destination: 0 }, refused: 0, unlinked: 0 }, ...over } as Run;
}

/** One call the container made, and the hit decoded from it when `decoded`. */
function containerCall(decoded: boolean, url = 'https://graph.facebook.com/v21.0/100000000000001/events'): (Request | Hit)[] {
  const r = req({ url, captured: 'serverContainer', initiator: 'serverContainer', outcome: 'stubbed' });
  const hit: Hit = {
    type: 'hit', id: newId('hit'), runId, stepId: null, requestId: r.id, t: 1, vendor: 'meta-capi', event: 'Purchase',
    consent: { analytics: 'unknown', ads: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} }, ids: {}, page: null,
    transport: 'POST', params: {}, fields: [], idFields: [], fieldsComplete: true,
  };
  return decoded ? [r, hit] : [r];
}

const RULES = `
expect:
  mustNot:
    - { vendor: meta-capi, event: Purchase, sentBy: server }
    - { vendor: meta-capi, event: Purchase }
    - { vendor: meta-capi, event: Purchase, sentBy: browser }
  must: []
`;
const scenario = (builtins = '') => parseScenario(`start: /\noptions: { serverHosts: [${HOST}]${builtins} }${RULES}`);

/** Browser requests with the given statuses. */
function browserRequests(statuses: (number | null)[]) {
  const requests = statuses.map(() => req());
  return { requests, responses: requests.flatMap((r, i) => (statuses[i] === null ? [] : [res(r, statuses[i]!)])) };
}

function evaluateRun(statuses: (number | null)[], calls: (Request | Hit)[], runOver: Partial<Run> = {}, builtins = '') {
  const { requests, responses } = browserRequests(statuses);
  return evaluate([run(runOver), ...requests, ...responses, ...calls], scenario(builtins));
}

const silentOf = (results: ReturnType<typeof evaluate>) => results.filter((r) => r.expectation === NAME);
const ruleResults = (results: ReturnType<typeof evaluate>) => results.filter((r) => r.expectation.startsWith('mustNot:'));

describe('a container that answered and sent no decoded call', () => {
  test('warns with counts only, and names the other calls', () => {
    const results = evaluateRun([200, 200, 204, 200, 200], [...containerCall(false), ...containerCall(false)]);
    const [silent] = silentOf(results);
    expect(silentOf(results)).toHaveLength(1);
    expect(silent).toMatchObject({
      pass: false,
      severity: 'warn',
      message: 'The server container answered 5 of 5 browser requests and sent no vendor call that Tagreeve decodes (2 other calls).',
    });
    expect(silent!.evidence).toHaveLength(5);
  });

  test('one other call reads in the singular, and none reads 0 other calls', () => {
    expect(silentOf(evaluateRun([200, 200], containerCall(false)))[0]!.message).toContain('(1 other call).');
    expect(silentOf(evaluateRun([200, 200], []))[0]!.message).toContain('(0 other calls).');
  });

  test('the evidence is the answered request IDs, and a rejected one is left out', () => {
    const { requests, responses } = browserRequests([200, 200, 400, 204]);
    const results = evaluate([run(), ...requests, ...responses], scenario());
    const [silent] = silentOf(results);
    expect(silent!.pass).toBe(false);
    expect(new Set(silent!.evidence)).toEqual(new Set([requests[0]!.id, requests[1]!.id, requests[3]!.id]));
    expect(silent!.message).toContain('answered 3 of 4 browser requests');
  });

  test('a reject cell adds its sentence, and a record with diagnostics adds its own', () => {
    const results = evaluateRun([200, 200], [], { consentCell: 'reject', serverContainer: { ...run().serverContainer!, diagnostics: { unrecognized: 3 } } } as Partial<Run>);
    expect(silentOf(results)[0]!.message).toBe(
      'The server container answered 2 of 2 browser requests and sent no vendor call that Tagreeve decodes (0 other calls). A reject cell may send nothing by design. The record keeps fixed diagnostic categories and counts.',
    );
    expect(silentOf(evaluateRun([200], []))[0]!.message).not.toContain('diagnostic');
  });

  test('the message holds no URL, host, path or ID', () => {
    const message = silentOf(evaluateRun([200, 200], containerCall(false)))[0]!.message;
    for (const absent of [HOST, '/g/collect', 'tid=', 'G-PWTEST0001', 'graph.facebook.com', 'req_']) expect(message).not.toContain(absent);
  });

  test('the check can be set to fail', () => {
    expect(silentOf(evaluateRun([200, 200], [], {}, ', builtins: { serverContainerSilent: fail }'))[0]).toMatchObject({ pass: false, severity: 'fail' });
  });
});

describe('what it leaves alone', () => {
  test('a container that sent a decoded call passes, counts the hits as the summary does and lists the answered requests', () => {
    const [first, hitA] = containerCall(true) as [Request, Hit];
    // One batched call can decode into two hits, and the summary counts hits.
    const hitB: Hit = { ...hitA, id: newId('hit') };
    const { requests, responses } = browserRequests([200, 200]);
    const results = evaluate([run(), ...requests, ...responses, first, hitA, hitB, ...containerCall(false)], scenario());
    const [silent] = silentOf(results);
    expect(silent).toMatchObject({ pass: true, message: 'The server container sent 2 vendor calls.' });
    expect(new Set(silent!.evidence)).toEqual(new Set(requests.map((r) => r.id)));
    expect(silentOf(evaluateRun([200], containerCall(true)))[0]!.message).toBe('The server container sent 1 vendor call.');
  });

  test('no counted request passes with the no-request message', () => {
    expect(silentOf(evaluateRun([], []))[0]).toMatchObject({ pass: true, message: 'No requests to the server container to check.' });
  });

  test('requests that were all rejected leave it not judged, and the rejected check says so', () => {
    const results = evaluateRun([400, 400, 400], []);
    expect(silentOf(results)[0]).toMatchObject({ pass: true, message: 'Not judged: the server container rejected most browser requests.' });
    expect(results.find((r) => r.expectation === 'builtin: serverContainerRejected')!.pass).toBe(false);
  });

  test('one rejected request of one answers nothing and is not judged', () => {
    expect(silentOf(evaluateRun([400], []))[0]).toMatchObject({ pass: true, message: 'Not judged: the server container answered no browser request.' });
  });

  test('a run with no container, and one whose container failed, get no result', () => {
    expect(silentOf(evaluateRun([200, 200], [], { serverContainer: undefined }))).toHaveLength(0);
    expect(silentOf(evaluateRun([200, 200], [], { serverContainer: { ...run().serverContainer!, error: 'exited' } } as Partial<Run>))).toHaveLength(0);
  });

  const legacy = async (name: string) => {
    const records = await readRun(fileURLToPath(new URL(`../../../fixtures/records/${name}.jsonl`, import.meta.url)));
    const { run: runRecord, truncatedAtLine, ...rest } = records;
    void truncatedAtLine;
    // The saved results of the old run are not input: evaluate writes its own.
    const input = [runRecord, ...Object.values(rest).flat()].filter((r): r is TagreeveRecord => (r as { type: string }).type !== 'result');
    return { records, results: evaluate(input, parseScenario('start: /\noptions: { serverHosts: [127.0.0.1] }\nexpect:\n  mustNot:\n    - { vendor: meta-capi, event: purchase, sentBy: server }\n  must: []')) };
  };

  test('a saved 0.14.2 record of a container that sent vendor calls is read and gets one passing result', async () => {
    const { records, results } = await legacy('server-container-0.14.2-vendor-calls');
    expect(records.run.recordSchemaVersion).toBe(5);
    expect(records.run.serverContainer).not.toHaveProperty('diagnostics');
    const serverHits = records.hits.filter((h) => records.requests.find((r) => r.id === h.requestId)?.captured === 'serverContainer').length;
    expect(serverHits).toBe(6);
    expect(silentOf(results)).toMatchObject([{ pass: true, message: 'The server container sent 6 vendor calls.' }]);
    expect(results.filter((r) => r.note === 'serverContainerSilent')).toEqual([]);
  });

  test('a saved 0.14.2 record of a silent container is read, warns, and its server mustNot cannot be evaluated', async () => {
    const { records, results } = await legacy('server-container-0.14.2-silent');
    expect(records.run.serverContainer).toMatchObject({ requests: 0 });
    expect(records.run.serverContainer).not.toHaveProperty('diagnostics');
    expect(silentOf(results)).toMatchObject([
      { pass: false, severity: 'warn', message: 'The server container answered 2 of 2 browser requests and sent no vendor call that Tagreeve decodes (0 other calls).' },
    ]);
    expect(ruleResults(results)[0]).toMatchObject({ pass: false, severity: 'warn', note: 'serverContainerSilent', message: MESSAGE });
  });
});

describe('the rules', () => {
  const rules = (results: ReturnType<typeof evaluate>) => {
    const [server, plain, browser] = ruleResults(results);
    return { server: server!, plain: plain!, browser: browser! };
  };

  test('a server mustNot and a mustNot with no sentBy that passed read cannot evaluate, a browser one keeps PASS', () => {
    const { server, plain, browser } = rules(evaluateRun([200, 200], []));
    for (const r of [server, plain]) expect(r).toMatchObject({ pass: false, severity: 'warn', note: 'serverContainerSilent', message: MESSAGE });
    expect(browser).toMatchObject({ pass: true });
    expect(browser.note).toBeUndefined();
  });

  test('every verdict is the one of a run without the check when a decoded call is there', () => {
    const { server, plain, browser } = rules(evaluateRun([200, 200], containerCall(true)));
    expect(server).toMatchObject({ pass: false });
    expect(server.note).not.toBe('serverContainerSilent');
    expect(plain.note).not.toBe('serverContainerSilent');
    expect(browser.pass).toBe(true);
  });

  test('a rejected container converts once, with the rejected note and not the silent one', () => {
    const results = evaluateRun([400, 400, 400], []);
    const { server } = rules(results);
    expect(server).toMatchObject({ pass: false, note: 'serverContainerRejected' });
    expect(results.filter((r) => r.note === 'serverContainerSilent')).toEqual([]);
  });

  test('a rule with a note of its own, a nested-name hint included, keeps it', () => {
    const nested: Hit = { ...(containerCall(true)[1] as Hit), requestId: 'req_browser', vendor: 'sgtm', fields: ['customerHashed.email'] };
    const { requests, responses } = browserRequests([200, 200]);
    const s = parseScenario(`start: /\noptions: { serverHosts: [${HOST}] }\nexpect:\n  mustNot:\n    - { vendor: sgtm, body.has: [email] }\n  must: []`);
    const [rule] = evaluate([run(), ...requests, ...responses, nested], s).filter((r) => r.expectation.startsWith('mustNot:'));
    expect(rule).toMatchObject({ pass: true, note: 'nestedNameOnly' });
  });

  test('a must that found too few server hits keeps its failing verdict', () => {
    const { requests, responses } = browserRequests([200, 200]);
    const s = parseScenario(`start: /\noptions: { serverHosts: [${HOST}] }\nexpect:\n  mustNot: []\n  must:\n    - { vendor: meta-capi, event: Purchase, sentBy: server }`);
    const must = evaluate([run(), ...requests, ...responses], s).find((r) => r.expectation.startsWith('must:'))!;
    expect(must.pass).toBe(false);
    expect(must.severity).not.toBe('warn');
    expect(must.note).toBeUndefined();
  });

  test('the check at fail still gives the rules a warning', () => {
    const { server } = rules(evaluateRun([200, 200], [], {}, ', builtins: { serverContainerSilent: fail }'));
    expect(server).toMatchObject({ pass: false, severity: 'warn', note: 'serverContainerSilent' });
  });
});
