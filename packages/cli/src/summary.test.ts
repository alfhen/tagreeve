import type { DataLayerEvent, Hit, Request, Result, RunRecords } from '@tagreeve/core';
import type { PushShape } from '@tagreeve/expect';
import { buildDataLayerNotHookedFlag, buildDataLayerReassignedFlags, buildFlags, buildTallyFlags, buildUnloadGapFlags, PayloadCounts } from '@tagreeve/recorder';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createIdentity, newId } from '@tagreeve/core';
import { evaluateTagRule, idHandover, parseScenario, SERVER_CONTAINER_IDLE_MESSAGE } from '@tagreeve/expect';
import { applyBaseline, buildSummary, dataLayerLabelRank, redactFlagDetail, countHits, exitCodeFor, formatDuration, formatSummary, type Summary } from './summary.ts';
import { NOTE_TEXT } from './report/model.ts';
import { main } from './main.ts';
import { runCommand } from './run.ts';
import { readVersion } from './version.ts';

const packageVersion = (JSON.parse(readFileSync(join(import.meta.dirname, '../../../package.json'), 'utf8')) as { version: string }).version;
const hit = (vendor: string, event: string | null) => ({ vendor, event }) as Hit;
const result = (pass: boolean) => ({ expectation: 'x', pass, evidence: [] }) as unknown as Result;

test('counts hits per vendor and event', () => {
  expect(countHits([hit('ga4', 'page_view'), hit('ga4', 'page_view'), hit('ga4', null), hit('meta', 'PageView')])).toEqual({
    ga4: { page_view: 2, '(no event)': 1 },
    meta: { PageView: 1 },
  });
});

test('counts name a canary value used as an event name', () => {
  const canaries = [{ source: 'urlParam' as const, name: 'gclid', value: 'TEST-GCLID-7-RUN-0001' }];
  expect(countHits([hit('ga4', 'TEST-GCLID-7-RUN-0001'), hit('ga4', 'page_view')], canaries)).toEqual({ ga4: { '(url param gclid)': 1, page_view: 1 } });
});

test('exit code is 1 when any result fails', () => {
  expect(exitCodeFor([result(true), result(true)])).toBe(0);
  expect(exitCodeFor([result(true), result(false)])).toBe(1);
});

test('formats failures with message and evidence, and the record path', () => {
  const summary: Summary = {
    runId: 'run_1',
    path: 'runs/run_1.jsonl',
    pass: false,
    ok: false,
    hits: { ga4: { purchase: 1 } },
    epochs: [{ label: 'undecided', startT: 0, endT: null }],
    flags: [{ kind: 'unknownDestination', detail: 'GET http://x.test/' }],
    results: [
      { expectation: 'must: a', pass: true, severity: 'fail', message: 'ok', evidence: [] },
      { expectation: 'mustNot: b', pass: false, severity: 'fail', message: 'found 1', evidence: ['hit_1'] },
    ],
  };
  const text = formatSummary(summary);
  expect(text).toContain('ga4: purchase x1');
  expect(text).toContain('PASS must: a');
  expect(text).toContain('FAIL mustNot: b');
  expect(text).toContain('evidence: hit_1');
  expect(text).toContain('Result: fail (1 of 2)');
  expect(text.trimEnd().endsWith('Record: runs/run_1.jsonl')).toBe(true);
});

test('groups unknown and first-party flags by host with counts and a few paths', () => {
  const flags = [
    ...['a', 'b', 'c', 'd', 'a'].map((p) => ({ kind: 'unknownDestination', detail: `GET https://t.example.net/${p}?x=1` })),
    { kind: 'unknownDestination', detail: 'POST https://u.example.net/p' },
    { kind: 'firstPartySubdomain', detail: 'POST https://sgtm.example.com/collect' },
    { kind: 'stubBypass', detail: 'It was not routed: https://x.test/' },
  ];
  const text = formatSummary({ runId: 'r', path: 'p', pass: true, ok: true, hits: {}, epochs: [], flags, results: [] });
  expect(text).toContain('unknownDestination: t.example.net x5 (/a, /b, /c and 1 more)');
  expect(text).toContain('unknownDestination: u.example.net x1 (/p)');
  expect(text).toContain('firstPartySubdomain: sgtm.example.com x1 (/collect)');
  expect(text).toContain('stubBypass: It was not routed: https://x.test/');
  expect(text).not.toContain('?x=1');
});

test('groups sandboxPageUrl flags by vendor with a count and an example path', () => {
  const sandbox = 'https://shop.example.com/web-pixels@abc/sandbox/modern/checkout';
  const flags = [
    ...[1, 2, 3].map((n) => ({ kind: 'sandboxPageUrl', detail: `ga4 received ${sandbox}?n=${n} as the page` })),
    { kind: 'sandboxPageUrl', detail: `meta received ${sandbox} as the page` },
  ];
  const text = formatSummary({ runId: 'r', path: 'p', pass: true, ok: true, hits: {}, epochs: [], flags, results: [] });
  expect(text).toContain('sandboxPageUrl: ga4 x3 (/web-pixels@abc/sandbox/modern/checkout)');
  expect(text).toContain('sandboxPageUrl: meta x1 (/web-pixels@abc/sandbox/modern/checkout)');
  expect(text).not.toContain('received');
  expect(text).not.toContain('?n=');
});

test('shows evidence for passing expectations, capped', () => {
  const ids = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7'];
  const summary: Summary = {
    runId: 'run_1',
    path: 'p.jsonl',
    pass: true,
    ok: true,
    hits: {},
    epochs: [],
    flags: [],
    results: [{ expectation: 'must: a', pass: true, severity: 'fail', message: 'ok', evidence: ids }],
  };
  const text = formatSummary(summary);
  expect(text).toContain('evidence: h1, h2, h3, h4, h5 and 2 more');
  expect(text).not.toContain('h6');
});

test('main prints the version and exits 2 on a usage error', async () => {
  const out: string[] = [];
  const err: string[] = [];
  const io = { stdout: (t: string) => void out.push(t), stderr: (t: string) => void err.push(t) };
  expect(await main(['--version'], io)).toBe(0);
  expect(out.join('')).toBe(`${readVersion()}\n`);
  expect(readVersion()).toBe(packageVersion);
  out.length = 0;
  expect(await main(['run', '--help'], io)).toBe(0);
  expect(out.join('')).toContain('Usage: tagreeve run <scenario.yml>');
  expect(out.join('')).not.toContain('install-browser');
  expect(await main(['run', 's.yml'], io)).toBe(2);
  expect(err.join('')).toContain('--site is required');
});

test('shows the withdrawn label with the state in the epochs lines', () => {
  const summary: Summary = {
    runId: 'run_1',
    path: 'runs/run_1.jsonl',
    pass: true,
    ok: true,
    hits: {},
    epochs: [
      { label: 'undecided', startT: 0, endT: 10 },
      { label: 'withdrawn', state: 'mixed', startT: 10, endT: null },
    ],
    flags: [],
    results: [],
  };
  const text = formatSummary(summary);
  expect(text).toContain('  undecided (10 ms)');
  expect(text).toContain('  withdrawn, mixed (to end)');
});

test('prints a scenario warning to stderr before running', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pw-warn-'));
  try {
    const scenario = join(dir, 'scenario.yml');
    await writeFile(scenario, 'start: /\nsteps:\n  - fill: { "#email": "jane.doe@gmail.com" }\n');
    const stderr: string[] = [];
    const code = await runCommand(
      { command: 'run', scenario, site: 'http://localhost:1', network: undefined, out: dir, seed: undefined, headed: false, netLog: false, autoconsentRules: [], gtmOverride: undefined, trackerList: undefined, baseline: undefined, vars: { undeclared: 'x' }, json: false },
      { stdout: () => {}, stderr: (text) => stderr.push(text) },
    );
    expect(code).toBe(2);
    expect(stderr.join('')).toContain('Warning: line 3');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('epoch durations are rounded: ms under a second, seconds with one decimal above', () => {
  expect(formatDuration(850)).toBe('850 ms');
  expect(formatDuration(849.6)).toBe('850 ms');
  expect(formatDuration(5628.000244140625)).toBe('5.6 s');
  expect(formatDuration(1000)).toBe('1.0 s');
  expect(formatDuration(999.6)).toBe('1.0 s');
  const summary: Summary = {
    runId: 'run_1',
    path: 'runs/run_1.jsonl',
    pass: true,
    ok: true,
    hits: {},
    epochs: [{ label: 'undecided', startT: 100, endT: 5728.000244140625 }],
    flags: [],
    results: [],
  };
  expect(formatSummary(summary)).toContain('  undecided (5.6 s)');
});

test('a failed warn result does not change the exit code', () => {
  const warn = { ...result(false), severity: 'warn' as const };
  expect(exitCodeFor([result(true), warn])).toBe(0);
  expect(exitCodeFor([warn, result(false)])).toBe(1);
});

const base: Summary = { runId: 'run_1', path: 'runs/run_1.jsonl', pass: true, ok: true, hits: {}, epochs: [], flags: [], results: [] };

test('a failed warn result prints a WARN line, its message and a warning count', () => {
  const text = formatSummary({
    ...base,
    pass: false,
    results: [
      { expectation: 'a', pass: true, severity: 'fail', message: undefined, evidence: [] },
      { expectation: 'b', pass: false, severity: 'warn', message: 'b went wrong', evidence: [] },
    ],
  });
  expect(text).toContain('  WARN b\n       b went wrong');
  expect(text).toContain('Result: pass with 1 warning');
  const mixed = formatSummary({
    ...base,
    results: [
      { expectation: 'a', pass: false, severity: 'fail', message: 'x', evidence: [] },
      { expectation: 'b', pass: false, severity: 'warn', message: 'y', evidence: [] },
    ],
  });
  expect(mixed).toContain('Result: fail (1 of 2) with 1 warning');
});

test('the Result line counts baseline warnings with the result warnings', () => {
  const warn = { expectation: 'b', pass: false, severity: 'warn' as const, message: 'y', evidence: [] };
  const withBaseline = (warnings: string[], drift = false, results: Summary['results'] = []) => {
    const s: Summary = { ...base, results };
    applyBaseline(s, { ...noDrift, drift, warnings });
    return formatSummary(s);
  };
  expect(withBaseline(['dataLayer a', 'dataLayer b', 'dataLayer c'])).toContain('Result: pass with 3 warnings');
  expect(withBaseline(['dataLayer a'])).toContain('Result: pass with 1 warning\n');
  expect(withBaseline(['dataLayer a', 'dataLayer b'], false, [warn])).toContain('Result: pass with 3 warnings');
  expect(withBaseline(['dataLayer a', 'dataLayer b'], true)).toContain('Result: fail (baseline drift) with 2 warnings');
  expect(withBaseline([], false, [warn])).toContain('Result: pass with 1 warning');
  expect(formatSummary(base)).toMatch(/Result: pass\n/);
});

test('possibleRealData flags collapse into one counted line', () => {
  const flags = Array.from({ length: 4 }, (_, i) => ({ kind: 'possibleRealData', detail: `request req_${i} carries 1 email value(s)` }));
  const text = formatSummary({ ...base, flags });
  expect(text).toContain('  possibleRealData: x4');
  expect(text).not.toContain('req_0');
});

test('sandboxPageUrl shows one example path', () => {
  const flags = ['a', 'b', 'c'].map((p) => ({ kind: 'sandboxPageUrl', detail: `meta received https://shop.example.com/${p}/sandbox/x as the page` }));
  const text = formatSummary({ ...base, flags });
  expect(text).toContain('sandboxPageUrl: meta x3 (/a/sandbox/x and 2 more)');
});

test('every --json result carries a severity, fail when the record has none', () => {
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [] } as unknown as RunRecords;
  const warn = { ...result(false), severity: 'warn' as const };
  const summary = buildSummary(records, [result(true), result(false), warn, { ...result(true), severity: 'warn' as const }], 'p');
  expect(summary.results.map((r) => r.severity)).toEqual(['fail', 'fail', 'warn', 'warn']);
});

test.each([
  ['nestedNameOnly', 'a plain name matches a top-level field only; use **.name to match at any depth'],
  ['stubNoCookies', 'stub mode: stubbed endpoints set no cookies, so this pass says nothing about server cookies'],
] as const)('prints the %s note under a passing result and keeps the code in the summary', (note, text) => {
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [] } as unknown as RunRecords;
  const passing = { expectation: 'mustNot: a', pass: true, evidence: [], note, message: 'secret-field' } as unknown as Result;
  const summary = buildSummary(records, [passing, result(true)], 'runs/run_1.jsonl');
  expect(summary.results[0]!.note).toBe(note);
  expect(summary.results[1]).not.toHaveProperty('note');
  const lines = formatSummary(summary).split('\n');
  const at = lines.indexOf('  PASS mustNot: a');
  expect(lines[at + 1]).toBe(`       note: ${text}`);
  expect(lines.join('\n')).not.toContain('secret-field');
});

test('skipped optional fields are listed under their step and carried in the summary', () => {
  const records = {
    run: { id: 'run_1' },
    hits: [],
    consentEpochs: [],
    flags: [],
    steps: [{ label: 'start' }, { label: 'fill-1', skippedFields: ['#phone'] }],
  } as unknown as RunRecords;
  const summary = buildSummary(records, [result(true)], 'p');
  expect(summary.skippedFields).toEqual([{ step: 'fill-1', selector: '#phone' }]);
  expect(formatSummary(summary)).toContain('Skipped fields\n  fill-1\n    SKIPPED FIELD #phone (not present)');
});

test('a test payment prints one line with the provider and host, and carries names only', () => {
  const records = {
    run: { id: 'run_1', site: 'https://shop.example.com/checkout?token=abc' },
    hits: [],
    consentEpochs: [],
    flags: [],
    steps: [{ label: 'start' }, { label: 'payment-1', payment: { provider: 'shopify-bogus', mode: 'test', testMode: 'marker' } }],
  } as unknown as RunRecords;
  const summary = buildSummary(records, [result(true)], 'p');
  expect(summary.testPayment).toEqual({ provider: 'shopify-bogus', host: 'shop.example.com', testMode: 'marker' });
  const text = formatSummary(summary);
  expect(text.split('\n')[0]).toBe('TEST PAYMENT: shopify-bogus on shop.example.com (test mode on page)');
  expect(JSON.stringify(summary)).not.toMatch(/token|12\/40|"1"/);
  const without = buildSummary({ ...records, steps: [{ label: 'start' }] } as unknown as RunRecords, [result(true)], 'p');
  expect(without).not.toHaveProperty('testPayment');
  expect(formatSummary(without)).not.toContain('TEST PAYMENT');
});

test('a declared test payment says so in the summary line and the JSON object', () => {
  const records = {
    run: { id: 'run_1', site: 'https://shop.example.com/checkout' },
    hits: [],
    consentEpochs: [],
    flags: [],
    steps: [{ label: 'payment-1', payment: { provider: 'shopify-test', mode: 'test', testMode: 'declared' } }],
  } as unknown as RunRecords;
  const summary = buildSummary(records, [result(true)], 'p');
  expect(summary.testPayment).toEqual({ provider: 'shopify-test', host: 'shop.example.com', testMode: 'declared' });
  expect(formatSummary(summary).split('\n')[0]).toBe('TEST PAYMENT: shopify-test on shop.example.com (test mode declared)');
});

const noDrift = { drift: false, added: 0, removed: 0, countChanges: 0, warnings: [], changes: [] };

test('a whole-key removed line of a blocked vendor gets the mark in the text only', () => {
  const line = 'removed fixture-vendor lib_loaded [epoch undecided]: analytics=denied; ids: none';
  const blocked = { kind: 'vendorHostBlocked', detail: 'blocked.localhost (fixture-vendor): 1 request failed with net::ERR_CONNECTION_REFUSED. A DNS or ad-block filter on this machine may block it.' };
  const make = (flags: Summary['flags']) => {
    const s: Summary = { ...base, flags };
    applyBaseline(s, { ...noDrift, drift: true, removed: 1, changes: [line] });
    return s;
  };
  const marked = make([blocked]);
  const before = structuredClone(marked.baseline!.changes);
  const text = formatSummary(marked);
  expect(text).toContain(`  ${line} (vendor host blocked)\n`);
  expect(marked.baseline!.changes).toEqual(before);
  const none = make([]);
  expect(none.flags.some((f) => f.kind === 'vendorHostBlocked')).toBe(false);
  const plain = formatSummary(none);
  expect(plain).toContain(`  ${line}\n`);
  expect(plain).not.toContain('vendor host blocked');
  const pick = (t: string, prefix: string) => t.split('\n').find((l) => l.startsWith(prefix));
  expect(pick(text, 'Baseline:')).toBe(pick(plain, 'Baseline:'));
  expect(pick(text, 'Result:')).toBe('Result: fail (baseline drift)');
  expect(pick(text, 'Result:')).toBe(pick(plain, 'Result:'));
});

test('baseline drift sets pass and ok to false, and no drift leaves them', () => {
  const drifted = { ...base };
  applyBaseline(drifted, { ...noDrift, drift: true, added: 1 });
  expect(drifted).toMatchObject({ pass: false, ok: false });
  expect(drifted.baseline?.drift).toBe(true);
  const same = { ...base };
  applyBaseline(same, noDrift);
  expect(same).toMatchObject({ pass: true, ok: true });
});

test('lists platform hosts in one line per platform', () => {
  const flags = [
    { kind: 'platformHost', detail: 'GET https://cdn.shopify.com/a?x=1' },
    { kind: 'platformHost', detail: 'GET https://cdn.shopify.com/b?x=1' },
    { kind: 'platformHost', detail: 'GET https://unlisted.example.invalid/b?x=1' },
  ];
  const text = formatSummary({ runId: 'r', path: 'p', pass: true, ok: true, hits: {}, epochs: [], flags, results: [] });
  expect(text).toContain('platformHost: shopify, 2 requests to 1 host (cdn 2)');
  expect(text).toContain('platformHost: GET https://unlisted.example.invalid/b?x');
});

test('platformHost summary lines hold names and counts only', () => {
  const email = 'pw-fixture@example.com';
  const values = [email, createHash('sha256').update(email).digest('hex'), encodeURIComponent(email), 'pwfake-cookie-value-0001'];
  const url = `https://cdn.shopify.com/a/${values[1]}?e=${values[0]}&u=${values[2]}&c=${values[3]}`;
  for (const v of values) expect(url).toContain(v);
  const flags = [{ kind: 'platformHost', detail: `GET ${url}` }];
  const text = formatSummary({ runId: 'r', path: 'p', pass: true, ok: true, hits: {}, epochs: [], flags, results: [] });
  expect(text).toContain('platformHost: shopify, 1 request to 1 host (cdn 1)');
  for (const v of values) expect(text).not.toContain(v);
});

test('a run from the stand-in container says so in the summary and in --json', () => {
  const records = { run: { id: 'run_x', testServerContainer: true }, hits: [], consentEpochs: [], flags: [], steps: [] } as unknown as RunRecords;
  const summary = buildSummary(records, [], 'run.jsonl');
  expect(summary.testServerContainer).toBe(true);
  expect(formatSummary(summary)).toContain('Server container: stand-in container (test seam)');
  const plain = buildSummary({ ...records, run: { id: 'run_x' } } as unknown as RunRecords, [], 'run.jsonl');
  expect(plain).not.toHaveProperty('testServerContainer');
  expect(formatSummary(plain)).not.toContain('stand-in');
});

function serverRecords(error?: string): RunRecords {
  const runId = newId('run');
  const requests = [0, 1, 2, 3].map((i) => ({ type: 'request', id: newId('request'), runId, t: i, captured: 'serverContainer' }));
  const browser = { type: 'hit', id: newId('hit'), runId, requestId: newId('request'), t: 0, vendor: 'meta', event: 'Purchase' };
  const via = (confidence: string) => ({ hitId: browser.id, by: 'eventId', confidence });
  const sent = (i: number, extra: object) => ({ type: 'hit', id: newId('hit'), runId, requestId: requests[i]!.id, t: 10 + i, vendor: 'ga4', event: 'purchase', ...extra });
  const hits = [browser, sent(0, { via: via('exact') }), sent(1, { via: via('exact') }), sent(2, { via: via('probable'), linkMiss: { eventId: 'none', clientId: 'answeredBefore' } }), sent(3, { linkMiss: { eventId: 'noMatch', clientId: 'answeredBefore' } })];
  return {
    run: { id: runId, serverContainer: { image: 'tagreeve-sgtm:1@sha256:abc', startedAt: 0, requests: 4, refused: 0, unlinked: 1, passThrough: { serverjs: 1, config: 1, destination: 1 }, ...(error && { error }) } },
    hits,
    requests,
    consentEpochs: [],
    flags: [],
    steps: [],
  } as unknown as RunRecords;
}

test.each([
  [2, '; 2 Stape loader requests sent as their real path'],
  [1, '; 1 Stape loader request sent as their real path'],
])('the summary line and --json show %i translated Stape loader requests', (requests, text) => {
  const records = serverRecords();
  const loses = "what Stape's hosting layer does with a loader request";
  records.run.serverContainer!.loaderUnwrapped = { loader: 'stape', requests, loses };
  const summary = buildSummary(records, [], 'run.jsonl');
  expect(summary.serverContainer?.loaderUnwrapped).toBe(requests);
  expect(JSON.stringify(summary)).not.toContain(loses);
  expect(formatSummary(summary).split('\n').find((l) => l.startsWith('Server container:'))).toContain(text);
  const plain = buildSummary(serverRecords(), [], 'run.jsonl');
  expect(plain.serverContainer).not.toHaveProperty('loaderUnwrapped');
  expect(formatSummary(plain)).not.toContain('Stape loader');
});

test('the summary counts the server container calls by link, in the line and in --json', () => {
  const summary = buildSummary(serverRecords(), [], 'run.jsonl');
  expect(summary.serverContainer).toEqual({ calls: 4, exact: 2, probable: 1, unlinked: 1, forwarded: 3, notExact: { eventId: { none: 1, noMatch: 1, several: 0 }, clientId: { noClientId: 0, noSameKeyHit: 0, severalSameKeyHits: 0, answeredBefore: 2, concurrentRequest: 0 } } });
  const text = formatSummary(summary);
  expect(text).toContain('Server container: image ok; 4 vendor calls, 2 linked exactly, 1 probable, 1 unlinked; 3 requests forwarded to Google');
  expect(text).toContain('Not shown: Stape-only features');
  expect(JSON.parse(JSON.stringify(summary)).serverContainer.calls).toBe(4);
});

test('notExact holds counts only and is not in the text line', () => {
  const records = serverRecords();
  expect(JSON.stringify(records)).toMatch(/hit_.*req_.*run_|run_.*req_.*hit_|req_.*hit_/);
  const summary = buildSummary(records, [], 'run.jsonl');
  const json = JSON.stringify(summary.serverContainer?.notExact);
  expect(json).toContain('answeredBefore');
  expect(json).not.toMatch(/hit_|req_|run_/);
  expect(formatSummary(summary)).not.toContain('notExact');
});

test('a container that failed shows its error class, and the stand-in stays marked', () => {
  const failed = formatSummary(buildSummary(serverRecords('exited'), [], 'run.jsonl'));
  expect(failed).toContain('Server container: failed (exited); 4 vendor calls');
  const records = serverRecords();
  records.run.testServerContainer = true;
  expect(formatSummary(buildSummary(records, [], 'run.jsonl'))).toContain('Server container: stand-in container (test seam); 4 vendor calls');
});

describe('the rejected requests suffix', () => {
  const rejectedResult = (over: object = {}) => ({
    type: 'result',
    id: newId('result'),
    runId: 'run_x',
    expectation: 'builtin: serverContainerRejected',
    pass: false,
    severity: 'warn',
    message: '22 of 27 requests to the server container were rejected (400: 22).',
    evidence: Array.from({ length: 22 }, () => newId('request')),
    ...over,
  }) as unknown as Result;
  const line = (records: RunRecords, results: Result[]) => formatSummary(buildSummary(records, results, 'run.jsonl')).split('\n').find((l) => l.startsWith('Server container:'))!;

  test('a warning or failing result adds the counts it holds, which the records do not', () => {
    expect(line(serverRecords(), [rejectedResult()])).toMatch(/forwarded to Google; 22 of 27 requests rejected$/);
    expect(line(serverRecords(), [rejectedResult({ severity: 'fail' })])).toContain('; 22 of 27 requests rejected');
  });

  test('a passing result and no result add nothing', () => {
    expect(line(serverRecords(), [rejectedResult({ pass: true, message: 'No requests to the server container to check.', evidence: [] })])).not.toContain('requests rejected');
    expect(line(serverRecords(), [])).not.toContain('requests rejected');
  });

  test('a failed container line has no suffix', () => {
    const failed = line(serverRecords('exited'), []);
    expect(failed).toContain('Server container: failed (exited); ');
    expect(failed).not.toContain('requests rejected');
    expect(line(serverRecords('exited'), [rejectedResult()])).not.toContain('requests rejected');
  });
});

test.each([
  [{ late: 1, incomplete: 0 }, '; 1 call after the recording stopped, not recorded'],
  [{ late: 2, incomplete: 0 }, '; 2 calls after the recording stopped, not recorded'],
  [{ late: 0, incomplete: 1 }, '; 1 call cut off before it was read'],
  [{ late: 0, incomplete: 3 }, '; 3 calls cut off before they were read'],
  [{ late: 2, incomplete: 1 }, '; 2 calls after the recording stopped, not recorded; 1 call cut off before it was read'],
])('the Server container line names the unrecorded counts %j', (unrecorded, text) => {
  const records = serverRecords();
  records.run.serverContainer!.unrecorded = unrecorded;
  const summary = buildSummary(records, [], 'run.jsonl');
  expect(summary.serverContainer?.unrecorded).toEqual(unrecorded);
  expect(JSON.parse(JSON.stringify(summary)).serverContainer.unrecorded).toEqual(unrecorded);
  expect(formatSummary(summary).split('\n').find((l) => l.startsWith('Server container:'))).toContain(text);
});

test('the Server container line has no unrecorded part for zero counts or a record without them', () => {
  for (const unrecorded of [{ late: 0, incomplete: 0 }, undefined]) {
    const records = serverRecords();
    if (unrecorded) records.run.serverContainer!.unrecorded = unrecorded;
    const line = formatSummary(buildSummary(records, [], 'run.jsonl')).split('\n').find((l) => l.startsWith('Server container:'))!;
    expect(line).not.toContain('recording stopped');
    expect(line).not.toContain('cut off');
  }
  expect(buildSummary(serverRecords(), [], 'run.jsonl').serverContainer).not.toHaveProperty('unrecorded');
});

test('a run without a container has no serverContainer field and no line', () => {
  const plain = buildSummary({ run: { id: 'run_x' }, hits: [], requests: [], consentEpochs: [], flags: [], steps: [] } as unknown as RunRecords, [], 'run.jsonl');
  expect(plain).not.toHaveProperty('serverContainer');
  expect(formatSummary(plain)).not.toContain('Server container');
});

test('the summary line holds no config, container ID or host', () => {
  const text = formatSummary(buildSummary(serverRecords(), [], 'run.jsonl'));
  for (const bad of ['GTM-', 'auth=', 'sha256', 'http']) expect(text).not.toContain(bad);
});

const EMAIL = 'pw-test.user%40example.test';
const HASH = 'a'.repeat(64);

test.each([
  ['unknownDestination', `GET https://t.example.net/px/a?email=${EMAIL}&h=${HASH}&x=1#top`, 'GET https://t.example.net/px/a?email&h&x'],
  ['firstPartySubdomain', `POST https://sgtm.example.com/collect?em=${EMAIL}&em=2`, 'POST https://sgtm.example.com/collect?em'],
  ['platformHost', 'GET https://www.googletagmanager.com/gtag/js?id=G-PWTEST0001', 'GET https://www.googletagmanager.com/gtag/js?id'],
  ['unknownDestination', `from the server container: POST https://s.example.net/g/collect?cid=1.2&e=${EMAIL}`, 'from the server container: POST https://s.example.net/g/collect?cid&e'],
  ['stubBypass', `It was not routed, so it was not stubbed: https://px.example.net/c?u=${EMAIL}`, 'It was not routed, so it was not stubbed: https://px.example.net/c?u'],
  ['possibleRedirectHop', 'It failed with no response; Chromium may have followed a redirect that was not recorded and not stubbed: https://px.example.net/r?to=https%3A%2F%2Fa.test', 'It failed with no response; Chromium may have followed a redirect that was not recorded and not stubbed: https://px.example.net/r?to'],
  ['sandboxPageUrl', `ga4 received https://shop.example.com/web-pixels@abc/sandbox/modern/?email=${EMAIL} as the page`, 'ga4 received https://shop.example.com/web-pixels@abc/sandbox/modern/?email as the page'],
])('buildSummary shows %s with query names only', (kind, detail, shown) => {
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [{ kind, detail }], steps: [] } as unknown as RunRecords;
  const summary = buildSummary(records, [], 'p');
  expect(summary.flags).toEqual([{ kind, detail: shown }]);
  expect(JSON.stringify(summary)).not.toMatch(/example\.test|pw-test|aaaaaaaa|G-PWTEST/);
});

test('a value-like query name is shown as (other)', () => {
  expect(redactFlagDetail(`GET https://t.example.net/u/a?${EMAIL}=1&${HASH}&ok=2`, 'unknownDestination')).toBe('GET https://t.example.net/u/a?(other)&ok');
  expect(redactFlagDetail('GET https://user:secret@t.example.net/a', 'unknownDestination')).toBe('GET https://t.example.net/a');
});

test('the summary of a name=value URL is the same after buildSummary then formatFlags', () => {
  const detail = `GET https://t.example.net/a?email=${EMAIL}&h=${HASH}&sid=pwfake-cookie-value-0001`;
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [{ kind: 'stubBypass', detail }], steps: [] } as unknown as RunRecords;
  const summary = buildSummary(records, [], 'p');
  expect(summary.flags[0]!.detail).toBe('GET https://t.example.net/a?email&h&sid');
  expect(formatSummary(summary)).toContain('stubBypass: GET https://t.example.net/a?email&h&sid\n');
});

test('the text summary prints a built summary without values and keeps the grouped lines', () => {
  const flags = [
    { kind: 'stubBypass', detail: `It was not routed, so it was not stubbed: https://px.example.net/c?u=${EMAIL}` },
    { kind: 'unknownDestination', detail: `GET https://t.example.net/a?email=${EMAIL}` },
    { kind: 'platformHost', detail: `GET https://www.googletagmanager.com/gtag/js?id=${EMAIL}` },
  ];
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags, steps: [] } as unknown as RunRecords;
  const text = formatSummary(buildSummary(records, [], 'p'));
  expect(text).toContain('stubBypass: It was not routed, so it was not stubbed: https://px.example.net/c?u');
  expect(text).toContain('unknownDestination: t.example.net x1 (/a)');
  expect(text).not.toMatch(/example\.test|pw-test/);
});

const FAKE_EMAIL = 'pw-test.user@example.test';
const PHONE = '+15555550123';

test.each([
  ['absolute', 'GET https://t.example.net/a/b?email=1&x=2', 'GET https://t.example.net/a/b?email&x'],
  ['protocol-relative', 'GET //t.example.net/a?email=1&x=2', 'GET //t.example.net/a?email&x'],
  ['relative', 'GET /a/b?email=1&x=2#frag', 'GET /a/b?email&x'],
  ['relative after a colon', 'It was not routed, so it was not stubbed: /px?email=1', 'It was not routed, so it was not stubbed: /px?email'],
  ['with a space in the query', 'GET https://t.example.net/a?email=a b&x=c d', 'GET https://t.example.net/a?email&x'],
  ['with a space in the path', 'GET https://t.example.net/a/b c/d?x=1', 'GET https://t.example.net/a/(other)/d?x'],
  ['a space in the query name', 'GET /a?pw fake name=1', 'GET /a?(other)'],
])('redactFlagDetail redacts a %s URL', (_form, detail, shown) => {
  expect(redactFlagDetail(detail, 'unknownDestination')).toBe(shown);
});

test.each([
  ['relative', `ga4 received /web-pixels@abc/sandbox/modern/account/${FAKE_EMAIL}?email=${FAKE_EMAIL} as the page`, 'ga4 received /web-pixels@abc/sandbox/modern/account/(other)?email as the page'],
  ['protocol-relative', 'meta received //shop.example.com/web-pixels@abc/sandbox/modern/?sid=pwfake-cookie-value-0001 as the page', 'meta received //shop.example.com/web-pixels@abc/sandbox/modern/?sid as the page'],
  ['with a space', 'ga4 received https://shop.example.com/web-pixels@abc/sandbox/modern/cart?q=a b c as the page', 'ga4 received https://shop.example.com/web-pixels@abc/sandbox/modern/cart?q as the page'],
  ['holding " received "', 'ga4 received /web-pixels@abc/sandbox/modern/?q=pw-test@example.test received x as the page', 'ga4 received /web-pixels@abc/sandbox/modern/?q as the page'],
])('the sandboxPageUrl page is redacted when it is %s', (_form, detail, shown) => {
  expect(redactFlagDetail(detail, 'sandboxPageUrl')).toBe(shown);
});

test('an unloadGap detail built by the recorder keeps its advice text and prints no event name value', () => {
  const name = 'pw-test@example.test';
  const event = { type: 'dataLayerEvent', id: 'dle_1', runId: 'run_1', stepId: null, t: 1000, event: name, gtmUniqueEventId: null, args: [{ event: name }], isConsentCommand: false } as unknown as DataLayerEvent;
  const hit = (vendor: string, hitEvent: string, t: number) => ({ type: 'hit', id: `hit_${vendor}`, runId: 'run_1', stepId: null, requestId: `req_${vendor}`, t, vendor, event: hitEvent });
  const [flag] = buildUnloadGapFlags({ runId: 'run_1' as never, events: [event], hits: [hit('sgtm', name, 1100), hit('ga4', 'page_view', 500)] as never, navigations: [4000] });
  expect(flag!.detail).toContain('"(other)"');
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [{ kind: 'unloadGap', detail: flag!.detail }], steps: [] } as unknown as RunRecords;
  const shown = buildSummary(records, [], 'p').flags[0]!.detail;
  expect(shown).toBe(flag!.detail);
  expect(shown).not.toContain(name);
  expect(shown).toContain('(design §5.3)');
});

test('an unlisted flag kind is masked at the end of its detail', () => {
  expect(redactFlagDetail('GET /a?email=1', 'futureKind')).toBe('GET /a?email');
  expect(redactFlagDetail('GET /a?email=1', 'unloadGap')).toBe('GET /a?email=1');
});

const flagRequest = (url: string, over: Partial<Request> = {}): Request => ({
  type: 'request', id: newId('request'), runId: 'run_1', stepId: null, t: 1, method: 'GET', url, resourceType: 'image', frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'passed', ...over,
}) as Request;
const built = (kind: string, input: Partial<Parameters<typeof buildFlags>[0]>) => {
  const flags = buildFlags({ runId: 'run_1' as never, networkMode: 'stub', siteUrl: 'https://shop.example.com/', requests: [], hits: [], routedRequestIds: new Set(), ...input }).filter((f) => f.kind === kind);
  expect(flags, `${kind} built`).toHaveLength(1);
  return flags[0]!;
};
const identity = createIdentity(7);
const foreign = 'pw-other.user@example.test';
const redirected = flagRequest('https://px.example.net/c?u=1', { id: 'req_hop' as never, outcome: 'failed', failure: 'net::ERR_FAILED' });
const sandboxed = { type: 'hit', id: 'hit_s', runId: 'run_1', stepId: null, requestId: 'req_s', t: 1, vendor: 'ga4', event: null, page: 'https://s.example.com/web-pixels@abc/sandbox/modern/a?q=1' } as unknown as Hit;

test.each([
  ['unknownDestination', built('unknownDestination', { requests: [flagRequest('https://t.example.net/a?email=1')] }), 'GET https://t.example.net/a?email'],
  ['firstPartySubdomain', built('firstPartySubdomain', { requests: [flagRequest('https://t.shop.example.com/a?email=1')] }), 'GET https://t.shop.example.com/a?email'],
  ['platformHost', built('platformHost', { requests: [flagRequest('https://cdn.shopify.com/s/trekkie.js?id=1', { resourceType: 'fetch' })] }), 'GET https://cdn.shopify.com/s/trekkie.js?id'],
  ['stubBypass', built('stubBypass', { requests: [flagRequest('https://region1.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001', { resourceType: 'fetch' })] }), 'It was not routed, so it was not stubbed: https://region1.google-analytics.com/g/collect?v&tid'],
  ['possibleRedirectHop', built('possibleRedirectHop', { requests: [redirected], handedToChromium: new Set([redirected.id]) }), 'It failed with no response; Chromium may have followed a redirect that was not recorded and not stubbed: https://px.example.net/c?u'],
  ['sandboxPageUrl', built('sandboxPageUrl', { hits: [sandboxed] }), 'ga4 received https://s.example.com/web-pixels@abc/sandbox/modern/a?q as the page'],
  ['possibleRealData', built('possibleRealData', { identity, requests: [flagRequest(`https://t.example.net/a?contact=${foreign}`)] }), undefined],
])('redactFlagDetail handles a %s detail as the recorder builds it', (kind, flag, shown) => {
  expect(flag.kind).toBe(kind);
  expect(flag.detail.length).toBeGreaterThan(0);
  const out = redactFlagDetail(flag.detail, flag.kind);
  expect(out).toBe(shown ?? flag.detail);
});

test('a possibleRealData detail is built from a request that holds a foreign email, and prints no value', () => {
  const flag = built('possibleRealData', { identity, requests: [flagRequest(`https://t.example.net/a?contact=${foreign}`)] });
  expect(flag.detail).toMatch(/^request req_\w+ carries 1 email value\(s\) that are not from the run identity, in contact at t\.example\.net$/);
  expect(redactFlagDetail(flag.detail, 'possibleRealData')).toBe(flag.detail);
});

const dataLayerFlag = (kind: string, flags: { kind: string; detail: string }[]): string => {
  expect(flags).toHaveLength(1);
  expect(flags[0]!.kind).toBe(kind);
  return flags[0]!.detail;
};
const runId = 'run_1' as never;
const incomplete = dataLayerFlag('dataLayerIncomplete', buildTallyFlags(runId, [{ frame: 0, d: 'tok', arrays: [{ layer: 'dataLayer', a: 1, length: 3, posted: 0 }], untrapped: [] }], new PayloadCounts()));
const notHooked = dataLayerFlag('dataLayerNotHooked', [buildDataLayerNotHookedFlag({ runId, loaders: [{ id: 'req_1' as never, name: 'x' }], hooked: [] })!]);
const reassigned = dataLayerFlag('dataLayerReassigned', buildDataLayerReassignedFlags({ runId, reassigns: [{ n: 0, t: 2, doc: 'd' }], loaders: [{ t: 1, doc: 'd' }] }));

test.each([
  ['netLogUnreadable', 'The net log could not be read, so requests sent while a frame unloads may be missing.'],
  ['serverContainerFailed', 'The server container did not run: timeout.'],
  ['dataLayerReassigned', reassigned],
  ['dataLayerNotHooked', notHooked],
  ['dataLayerIncomplete', incomplete],
])('redactFlagDetail keeps a %s detail whole', (kind, detail) => {
  expect(redactFlagDetail(detail, kind)).toBe(detail);
});

test('a path segment that holds an email, a phone or a hash reads (other)', () => {
  const detail = `GET https://t.example.net/account/${FAKE_EMAIL}/${encodeURIComponent(PHONE)}/${HASH}/orders`;
  expect(redactFlagDetail(detail, 'unknownDestination')).toBe('GET https://t.example.net/account/(other)/(other)/(other)/orders');
});

test('a sandbox prefix keeps its web-pixels hash and mode', () => {
  expect(redactFlagDetail(`ga4 received https://shop.example.com/web-pixels@${'a1b2c3'.repeat(6)}/custom/web-pixel-1@1/sandbox/modern/cart/${HASH} as the page`, 'sandboxPageUrl')).toBe(
    `ga4 received https://shop.example.com/web-pixels@${'a1b2c3'.repeat(6)}/custom/web-pixel-1@1/sandbox/modern/cart/(other) as the page`,
  );
});

test('a bare query item reads (other) and a name=value item shows its name', () => {
  expect(redactFlagDetail('GET https://t.example.net/a?pwfake-cookie-value-0001', 'unknownDestination')).toBe('GET https://t.example.net/a?(other)');
  expect(redactFlagDetail('GET https://t.example.net/a?ok=1&pwfake-cookie-value-0001', 'unknownDestination')).toBe('GET https://t.example.net/a?ok&(other)');
});

test('a percent-encoded separator in a query name does not split it', () => {
  expect(redactFlagDetail('GET https://t.example.net/a?k%26sid%3Dpwfake-cookie-value-0001=1&ok=2', 'unknownDestination')).toBe('GET https://t.example.net/a?(other)&ok');
});

test('a buildSummary flag with a relative page leaks nothing', () => {
  const detail = `ga4 received /web-pixels@abc/sandbox/modern/account/${FAKE_EMAIL}?email=${FAKE_EMAIL}&sid=pwfake-cookie-value-0001 as the page`;
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [{ kind: 'sandboxPageUrl', detail }], steps: [] } as unknown as RunRecords;
  const summary = buildSummary(records, [], 'p');
  for (const output of [JSON.stringify(summary), formatSummary(summary)]) expect(output).not.toMatch(/example\.test|pw-test|pwfake-cookie/);
});

test('the summary has a Label line only when the run has a label', () => {
  const base: Summary = { runId: 'r', path: 'p', pass: true, ok: true, hits: {}, epochs: [], flags: [], results: [] };
  expect(formatSummary({ ...base, label: 'ca-307' }).split('\n')[0]).toBe('Label: ca-307');
  expect(formatSummary(base)).not.toContain('Label:');
});

test('buildSummary carries the run label and omits the key without one', () => {
  const records = (label?: string) => ({ run: { id: 'run_1', ...(label && { label }) }, hits: [], consentEpochs: [], flags: [] }) as unknown as RunRecords;
  expect(buildSummary(records('ca-307'), [], 'p').label).toBe('ca-307');
  expect(buildSummary(records(), [], 'p')).not.toHaveProperty('label');
});

test('the Defaults line names each default used and is absent without one', () => {
  const base: Summary = { runId: 'r', path: 'p', pass: true, ok: true, hits: {}, epochs: [], flags: [], results: [] };
  expect(formatSummary(base)).not.toContain('Defaults:');
  const text = formatSummary({ ...base, defaults: [{ setting: 'trackerList', path: 'tagreeve/trackers.json' }] });
  expect(text).toContain('Defaults: tagreeve/trackers.json (tracker list)');
});

test('the Defaults line names the project config first, and a --config path is not a default', () => {
  const base: Summary = { runId: 'r', path: 'p', pass: true, ok: true, hits: {}, epochs: [], flags: [], results: [] };
  const text = formatSummary({ ...base, defaults: [{ setting: 'config', path: 'tagreeve/config.yml' }, { setting: 'trackerList', path: 'tagreeve/trackers.json' }] });
  expect(text).toContain('Defaults: tagreeve/config.yml (project config), tagreeve/trackers.json (tracker list)');
  expect(formatSummary({ ...base, defaults: [{ setting: 'config', path: 'tagreeve/config.yml' }] })).toContain('Defaults: tagreeve/config.yml (project config)');
});

test('the dataLayer line counts pushes and events, and no pushed value reaches the summary', () => {
  const dle = (event: string, id: number) => ({ id: `dle_${id}`, stepId: null, event, args: [{ event, secret: 'value-1' }], isConsentCommand: false, frame: { main: true, n: 0 } });
  const records = {
    run: { id: 'run_1' },
    hits: [],
    consentEpochs: [],
    flags: [],
    steps: [],
    dataLayerEvents: [dle('purchase', 1), dle('purchase', 2), dle('add_to_cart', 3), dle('view_item', 4), dle('page_view', 5)],
  } as unknown as RunRecords;
  const summary = buildSummary(records, [result(true)], 'p');
  expect(summary.dataLayer!.pushes).toBe(5);
  const text = formatSummary(summary);
  expect(text).toContain('dataLayer: 5 pushes, 4 events (add_to_cart, page_view, purchase, …); shapes in --json');
  expect(JSON.stringify(summary)).not.toContain('value-1');
});

test('a run with no pushes has no dataLayer line or field', () => {
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [], steps: [], dataLayerEvents: [] } as unknown as RunRecords;
  const summary = buildSummary(records, [result(true)], 'p');
  expect(summary).not.toHaveProperty('dataLayer');
  expect(formatSummary(summary)).not.toContain('dataLayer');
});

const tagRecords = (over: Record<string, unknown>) => ({ run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [], steps: [], dataLayerEvents: [], tagReports: [], ...over }) as unknown as RunRecords;
const tagReport = (id: string, tags: { id: string; name: string | null; status: string }[], container = 'GTM-PWTEST1') => ({ type: 'tagReport', id, container, side: 'web', event: 'gtm.js', t: 1, tags });
const gtmOverride = (expectedTags: { id: string; name: string | null }[], container = 'GTM-PWTEST1') => ({ container, gtmPreview: 'env-1', gtmAuth: '[redacted]', applied: [], expectedTags });

test('the Tags line counts fired and failed tags and names the expected tags that did not fire', () => {
  const records = tagRecords({
    run: { id: 'run_1', gtmOverride: gtmOverride([{ id: '13', name: 'Meta - PageView' }, { id: '45', name: 'GA4 - Purchase' }]) },
    tagReports: [tagReport('tag_1', [{ id: '11', name: 'GA4 - Config', status: 'success' }, { id: '13', name: null, status: 'failure' }, { id: '14', name: null, status: 'success' }])],
  });
  const summary = buildSummary(records, [result(true)], 'p');
  expect(formatSummary(summary)).toContain('Tags GTM-PWTEST1: 3 fired, 1 failed (13 Meta - PageView: failure), 1 expected did not fire (45 GA4 - Purchase)');
  expect(summary.tags!['GTM-PWTEST1']).toMatchObject({ reports: 1, notFired: [{ id: '45', name: 'GA4 - Purchase' }] });
});

test('an override run with no report says so, and --json has one shape with the hint', () => {
  const summary = buildSummary(tagRecords({ run: { id: 'run_1', gtmOverride: gtmOverride([{ id: '45', name: null }]) } }), [result(true)], 'p');
  expect(formatSummary(summary)).toContain('Tags: no reports from GTM-PWTEST1. Install the reporter: tagreeve template web --json');
  expect(summary.tags).toEqual({ 'GTM-PWTEST1': { reports: 0, hint: 'tagreeve template web --json', side: 'web' } });
});

test('reports without an override give fired tags and a null notFired', () => {
  const summary = buildSummary(tagRecords({ tagReports: [tagReport('tag_1', [{ id: '11', name: 'GA4 - Config', status: 'success' }])] }), [result(true)], 'p');
  expect(formatSummary(summary)).toContain('Tags GTM-PWTEST1: 1 fired');
  expect(summary.tags!['GTM-PWTEST1']).toMatchObject({ notFired: null });
});

test('a server report has its own Tags line, with masked names, statuses and ids', () => {
  const fake = 'pw-fixture@example.com';
  const server = { ...tagReport('tag_2', [{ id: '7', name: `Lead - ${fake}`, status: fake }, { id: fake, name: null, status: 'failure' }]), side: 'server' };
  expect(server.tags[0]!.name).toContain(fake);
  const summary = buildSummary(tagRecords({ tagReports: [tagReport('tag_1', [{ id: '11', name: null, status: 'success' }]), server] }), [result(true)], 'p');
  const entry = summary.tags!['GTM-PWTEST1/server']!;
  expect(entry.side).toBe('server');
  expect(JSON.stringify(summary)).not.toContain('pw-fixture');
  const text = formatSummary(summary);
  expect(text).not.toContain('pw-fixture');
  expect(text).toContain('Tags GTM-PWTEST1: 1 fired');
  expect(text).toContain('Tags GTM-PWTEST1/server: 2 fired, 2 failed ((other): failure, 7 (other): (other))');
});

test('a run with no reports and no override has no Tags line or field', () => {
  const summary = buildSummary(tagRecords({}), [result(true)], 'p');
  expect(summary).not.toHaveProperty('tags');
  expect(formatSummary(summary)).not.toContain('Tags');
});

test('tag names in the summary are masked: an email reads (other), the redacted auth stays', () => {
  const records = tagRecords({
    tagReports: [tagReport('tag_1', [{ id: '88', name: 'Lead - pw-fixture@example.com', status: 'failure' }, { id: '89', name: '[redacted]', status: 'success' }])],
  });
  const summary = buildSummary(records, [result(true)], 'p');
  const text = formatSummary(summary);
  expect(text).toContain('88 (other): failure');
  expect(JSON.stringify(summary) + text).not.toContain('pw-fixture');
  expect(JSON.stringify(summary)).toContain('[redacted]');
});

test('a checkout token or a GID in a tag name reads (other) in the JSON and the text', () => {
  const records = tagRecords({
    tagReports: [tagReport('tag_1', [
      { id: '90', name: 'Thanks /checkouts/c/0f3e9a7b2c1d4e5f6a7b8c9d0e1f2a3b/thank-you', status: 'failure' },
      { id: '91', name: 'Order gid://shopify/Order/5551234567890', status: 'failure' },
    ])],
  });
  const summary = buildSummary(records, [result(true)], 'p');
  const all = JSON.stringify(summary) + formatSummary(summary);
  expect(all).not.toContain('0f3e9a7b');
  expect(all).not.toContain('5551234567890');
  expect(formatSummary(summary)).toContain('90 (other): failure');
  expect(formatSummary(summary)).toContain('91 (other): failure');
});

test('the dataLayer line lists page events before consent, gtag and gtm labels', () => {
  const frame = { main: true, n: 0 };
  const dataLayerEvents = [
    { id: 'dle_1', stepId: null, event: null, args: ['consent', 'default', { ad_storage: 'denied' }], isConsentCommand: true, frame },
    { id: 'dle_2', stepId: null, event: null, args: ['config', 'G-PWTEST0001'], isConsentCommand: false, frame },
    { id: 'dle_3', stepId: null, event: 'gtm.js', args: [{ event: 'gtm.js' }], isConsentCommand: false, frame },
    { id: 'dle_4', stepId: null, event: 'purchase', args: [{ event: 'purchase' }], isConsentCommand: false, frame },
  ];
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [], steps: [], dataLayerEvents } as unknown as RunRecords;
  expect(formatSummary(buildSummary(records, [result(true)], 'p'))).toContain('dataLayer: 4 pushes, 4 events (purchase, consent default, gtag config, …); shapes in --json');
});

test('dataLayerLabelRank ranks a command label only for a gtag push', () => {
  const shape = (event: string, kind: PushShape['kind']): PushShape => ({ event, kind, frame: 'main', count: 1, paths: [], ids: [] });
  expect(dataLayerLabelRank(shape('consent update', 'gtag'))).toBe(1);
  expect(dataLayerLabelRank(shape('gtag config', 'gtag'))).toBe(2);
  expect(dataLayerLabelRank(shape('consent x', 'object'))).toBe(0);
  expect(dataLayerLabelRank(shape('gtag config', 'object'))).toBe(0);
  expect(dataLayerLabelRank(shape('purchase', 'gtag'))).toBe(0);
  expect(dataLayerLabelRank(shape('gtm.js', 'object'))).toBe(3);
});

test('possibleRealDataPush flags collapse into one counted line', () => {
  const details = Array.from({ length: 3 }, (_, i) => `dataLayer push dle_${i} carries 1 email value(s) that are not from fake.person@example.test`);
  const flags = details.map((detail) => ({ kind: 'possibleRealDataPush', detail }));
  expect(JSON.stringify(flags)).toContain('fake.person@example.test');
  const text = formatSummary({ ...base, flags });
  expect(text.split('\n').filter((l) => l.includes('possibleRealDataPush'))).toEqual(['  possibleRealDataPush: x3']);
  expect(text).not.toContain('fake.person');
});

function canaryRecords(withCanaries: boolean): RunRecords {
  const canaries = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid'].map((name) => ({ source: 'urlParam', name, value: `TEST-${name.toUpperCase()}-7-RUN-0001` }));
  return { run: { id: newId('run'), ...(withCanaries && { canaries }) }, hits: [], requests: [], consentEpochs: [], flags: [], steps: [] } as unknown as RunRecords;
}

test('a canary run shows the Canaries line and names in --json, and never a value', () => {
  const summary = buildSummary(canaryRecords(true), [], 'run.jsonl');
  expect(formatSummary(summary)).toContain('Canaries: gclid, gbraid, wbraid, fbclid, msclkid, ttclid on the start URL; identity email and phone');
  expect(summary.canaries).toEqual(['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid', 'email', 'phone']);
  expect(JSON.stringify(summary)).not.toContain('TEST-');
});

test('buildSummary names canary forms in hit events and dataLayer labels, never the value', () => {
  const records = canaryRecords(true);
  const value = 'TEST-GCLID-7-RUN-0001';
  const encoded = Buffer.from(value).toString('base64');
  records.hits = [{ vendor: 'ga4', event: value }, { vendor: 'ga4', event: encoded }] as unknown as RunRecords['hits'];
  records.dataLayerEvents = [{ id: 'dle_1', stepId: null, event: value, args: [{ event: value }], isConsentCommand: false, frame: { main: true, n: 0 } }] as unknown as RunRecords['dataLayerEvents'];
  const summary = buildSummary(records, [], 'run.jsonl');
  const text = formatSummary(summary) + JSON.stringify(summary);
  expect(text).not.toContain(value);
  expect(text).not.toContain(encoded);
  expect(summary.hits.ga4).toEqual({ '(url param gclid)': 2 });
  expect(JSON.stringify(summary.dataLayer)).toContain('(url param gclid)');
});

test('a run without canaries has no Canaries line and no canaries key', () => {
  const summary = buildSummary(canaryRecords(false), [], 'run.jsonl');
  expect(formatSummary(summary)).not.toContain('Canaries:');
  expect(summary).not.toHaveProperty('canaries');
});

describe('canary flags in the text summary', () => {
  const route = (i: number) => ({ kind: 'identifierRoute', detail: `url param gclid -> request to host${i}.example, param x${i}, base64` });
  const searched = { kind: 'canarySearch', detail: 'Searched 4 requests to non-first-party hosts. Not searched: headers (Referer and Cookie).' };

  test('shows at most 5 route lines and the searched line', () => {
    const text = formatSummary({ ...base, flags: [...Array.from({ length: 7 }, (_, i) => route(i)), searched] });
    expect(Array.from({ length: 7 }, (_, i) => text.includes(`host${i}.example`)).filter(Boolean)).toHaveLength(5);
    expect(text.split('\n').filter((l) => l.includes('canarySearch'))).toHaveLength(1);
    expect(text).toContain('2 more routes in the record');
  });

  test('a run with fewer routes shows each of them', () => {
    const text = formatSummary({ ...base, flags: [route(0), route(1), route(2), searched] });
    for (const i of [0, 1, 2]) expect(text).toContain(`host${i}.example`);
    expect(text).not.toContain('more routes');
  });
});

describe('a not-judged note under a passing result', () => {
  const NOTE = 'the consent update was not in the dataLayer, so the update gap and the state after the decision were not judged';
  const base = { runId: 'run_1', path: 'runs/run_1.jsonl', pass: true, ok: true, hits: {}, epochs: [], flags: [] };
  const text = (expectation: string, message: string) => formatSummary({ ...base, results: [{ expectation, pass: true, severity: 'warn', message, evidence: [] }] } as Summary);

  test('a builtin pass with a not-judged note prints it under the PASS line', () => {
    expect(text('builtin: consentModeOrder', NOTE)).toContain(`  PASS builtin: consentModeOrder\n       ${NOTE}\n`);
  });

  test('a consentModeSetup pass with one hit lacking gcd prints the note under PASS', () => {
    const m = 'Expected Consent Mode signals to be set on Google hits, found every signal set (gcd letters: G-PWTEST0001 pppp). 1 Google hit carried no readable gcd, so the setup was not judged for it.';
    expect(text('builtin: consentModeSetup', m)).toContain(`  PASS builtin: consentModeSetup\n       ${m}\n`);
  });

  test('a plain found-it-so pass and a no-update-needed pass print no message', () => {
    for (const m of ['Expected the consent default before the first config command in each queue, found it so (1 queue).', 'no update was needed: the default denies all four']) {
      const t = text('builtin: consentModeOrder', m);
      expect(t).toContain('  PASS builtin: consentModeOrder\n');
      expect(t).not.toContain(m);
    }
  });

  test('a passing rule result never prints its message', () => {
    expect(text('builtin: consentModeOrder', NOTE)).toContain(`  PASS builtin: consentModeOrder\n       ${NOTE}\n`);
    for (const e of ['must: {"vendor":"ga4"}', 'mustNot: {"vendor":"ga4"}', 'rule']) {
      const t = text(e, NOTE);
      expect(t).toContain(`  PASS ${e}\n`);
      expect(t).not.toContain(NOTE);
    }
  });

  test('the real messages of earlyIdentityPush and idHandover that say nothing was checked print under PASS', () => {
    const cases: [string, string | undefined][] = [
      ['builtin: earlyIdentityPush', 'No identity was given and the run record holds none, so the pushes before consent were not judged.'],
      ['builtin: idHandover', idHandover([], new Map())?.message],
    ];
    for (const [e, m] of cases) {
      expect(m).toBeTruthy();
      expect(text(e, m!)).toContain(`  PASS ${e}\n       ${m}\n`);
    }
  });
});

test('the text summary prints a frame move as one line and counts the lines it shows, while the summary keeps both', () => {
  const removed = 'dataLayer removed event add_to_cart [epoch undecided, frame embedded, kind object]';
  const added = 'dataLayer new event add_to_cart [epoch undecided, frame main, kind object]';
  const summarize = (warnings: string[]) => {
    const s: Summary = { ...base, results: [] };
    applyBaseline(s, { ...noDrift, warnings });
    return { s, text: formatSummary(s) };
  };
  const { s, text } = summarize([removed, added]);
  expect(text).toContain('  Warning: dataLayer moved event add_to_cart from frame embedded to main [epoch undecided]');
  expect(text).not.toMatch(/removed event add_to_cart|new event add_to_cart/);
  expect(text).toContain('Result: pass with 1 warning\n');
  expect(JSON.parse(JSON.stringify(s)).baseline.warnings).toEqual([removed, added]);

  const ambiguous = [removed, added, 'dataLayer new event add_to_cart [epoch undecided, frame unknown, kind object]'];
  const both = summarize(ambiguous).text;
  for (const line of ambiguous) expect(both).toContain(`  Warning: ${line}`);
  expect(both).toContain('Result: pass with 3 warnings');
});

test('redactFlagDetail returns a vendorHostBlocked detail unchanged', () => {
  const several = 'bat.bing.com (microsoft-uet): 3 requests failed: 2 with net::ERR_CONNECTION_REFUSED, 1 with net::ERR_NAME_NOT_RESOLVED. A DNS or ad-block filter on this machine may block it.';
  const one = 'blocked.localhost (fixture-vendor): 1 request failed with net::ERR_CONNECTION_REFUSED. A DNS or ad-block filter on this machine may block it.';
  expect(redactFlagDetail(several, 'vendorHostBlocked')).toBe(several);
  expect(redactFlagDetail(one, 'vendorHostBlocked')).toBe(one);
});

test('an undecodedPayload detail is shown word for word and not grouped', () => {
  const details = [
    'shop.example/path/t: 3 request(s) with an encoded payload in "d" matched no decoder, so stub mode did not stub them. A tracker list entry for this path stubs them, and every other request to the path or under it (--tracker-list).',
    'shop.example/path/l: 1 request(s) with an encoded payload in "k" matched no decoder, so stub mode did not stub them. It looks like a custom loader request for a path that no decoder knows.',
    'shop.example/path/(other)/t: 2 request(s) with an encoded payload in "(other)" matched no decoder, so stub mode did not stub them.',
  ];
  for (const detail of details) {
    expect(redactFlagDetail(detail, 'undecodedPayload')).toBe(detail);
    const text = formatSummary({ ...base, flags: [{ kind: 'undecodedPayload', detail }] });
    const lines = text.split('\n');
    expect(lines.filter((l) => l.includes(`undecodedPayload: ${detail}`))).toHaveLength(1);
    expect(lines.indexOf('Flags')).toBeGreaterThanOrEqual(0);
    expect(lines.findIndex((l) => l.includes('undecodedPayload:'))).toBeGreaterThan(lines.indexOf('Flags'));
  }
});

test('the Baseline line puts count changes after a semicolon, outside the drift part', () => {
  const line = (drift: boolean, added: number, removed: number) => {
    const s = { ...base };
    applyBaseline(s, { ...noDrift, drift, added, removed, countChanges: 2 });
    return formatSummary(s).split('\n').filter((l) => l.startsWith('Baseline:'));
  };
  expect(line(true, 1, 2)).toEqual(['Baseline: drift (1 added, 2 removed; 2 count changes, not drift)']);
  expect(line(false, 0, 0)).toEqual(['Baseline: no drift (0 added, 0 removed; 2 count changes, not drift)']);
});

test('the Baseline line leaves out the count-change part at 0 and says 1 count change at 1', () => {
  const line = (countChanges: number) => {
    const s = { ...base };
    applyBaseline(s, { ...noDrift, drift: true, added: 1, removed: 2, countChanges });
    return formatSummary(s).split('\n').filter((l) => l.startsWith('Baseline:'));
  };
  expect(line(0)).toEqual(['Baseline: drift (1 added, 2 removed)']);
  expect(line(1)).toEqual(['Baseline: drift (1 added, 2 removed; 1 count change, not drift)']);
  expect(line(3)).toEqual(['Baseline: drift (1 added, 2 removed; 3 count changes, not drift)']);
  const s = { ...base };
  applyBaseline(s, { ...noDrift });
  expect(formatSummary(s)).toContain('Baseline: no drift (0 added, 0 removed)');
});

describe('baseline path warnings in text', () => {
  const withWarnings = (warnings: string[]) => {
    const s = { ...base };
    applyBaseline(s, { ...noDrift, warnings });
    return s;
  };
  const kinds = [
    'dataLayer missing path ecommerce.value (number) in purchase [epoch undecided, frame main]',
    'dataLayer type change value: number -> string in purchase [epoch undecided, frame main]',
    'dataLayer new path ecommerce.a (string) in purchase [epoch undecided, frame main]',
    'dataLayer new path ecommerce.b (string) in purchase [epoch undecided, frame main]',
    'dataLayer new path ecommerce.c (string) in purchase [epoch undecided, frame main]',
    'dataLayer moved path ecommerce.d (string) in purchase from epoch undecided to granted [frame main]',
  ];

  test('missing paths and type changes stay, new and moved paths fold into one line, and Result counts the lines shown', () => {
    const s = withWarnings(kinds);
    const lines = formatSummary(s).split('\n');
    const warns = lines.filter((l) => l.startsWith('  Warning:'));
    expect(warns).toEqual([
      `  Warning: ${kinds[0]}`,
      `  Warning: ${kinds[1]}`,
      '  Warning: dataLayer new or moved paths: 3 new, 1 moved. Run with --json for the paths.',
    ]);
    expect(lines.some((l) => l.includes('dataLayer new path ') || l.includes('dataLayer moved path '))).toBe(false);
    expect(warns[2]).not.toMatch(/ecommerce/);
    expect(lines).toContain('Result: pass with 3 warnings');
    expect(JSON.parse(JSON.stringify(s)).baseline.warnings).toEqual(kinds);
  });

  test('no fold line without a new or moved path', () => {
    const input = kinds.slice(0, 2);
    expect(input.every((l) => !l.includes('new path') && !l.includes('moved path'))).toBe(true);
    const text = formatSummary(withWarnings(input));
    for (const l of input) expect(text).toContain(`  Warning: ${l}`);
    expect(text).not.toContain('new or moved paths');
  });

  test('the fold line names only the kinds above 0', () => {
    const text = formatSummary(withWarnings(kinds.slice(2, 4)));
    expect(text.split('\n')).toContain('  Warning: dataLayer new or moved paths: 2 new. Run with --json for the paths.');
  });
});

describe('the idle server container note', () => {
  const rule = parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { tag: { id: "11", side: server } }\n').expect.must[0]!;
  const base = { reports: [], expected: undefined, serverContainerRan: true };
  const asResult = (o: ReturnType<typeof evaluateTagRule>, expectation: string): Result => ({ expectation, pass: o.pass, evidence: [], message: o.message, note: o.note, severity: 'warn' }) as unknown as Result;
  const linesOf = (results: Result[]) => formatSummary(buildSummary({ run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [] } as unknown as RunRecords, results, 'runs/run_1.jsonl')).split('\n');

  test.each([false, true])('leaves out the old note for the idle container, reject cell %s', (rejectCell) => {
    const idle = evaluateTagRule(rule, { ...base, serverContainerIdle: true, rejectCell });
    const ran = evaluateTagRule(rule, base);
    expect(idle.note).toBe('noServerTagReports');
    expect(ran.note).toBe('noServerTagReports');
    expect(idle.message?.startsWith(SERVER_CONTAINER_IDLE_MESSAGE)).toBe(true);
    expect(ran.message?.startsWith(SERVER_CONTAINER_IDLE_MESSAGE)).toBe(false);
    const results = [asResult(idle, 'idle'), asResult(ran, 'ran')];
    const summary = buildSummary({ run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [] } as unknown as RunRecords, results, 'runs/run_1.jsonl');
    expect(summary.results.map((r) => r.note)).toEqual(['noServerTagReports', 'noServerTagReports']);
    const lines = formatSummary(summary).split('\n');
    const at = lines.indexOf('  WARN idle');
    expect(lines[at + 1]).toBe(`       ${idle.message}`);
    const next = lines.findIndex((l, i) => i > at && l.startsWith('  WARN'));
    expect(lines.slice(at, next).some((l) => l.startsWith('       note:'))).toBe(false);
    const ranAt = lines.indexOf('  WARN ran');
    expect(lines[ranAt + 1]).toBe(`       note: ${NOTE_TEXT.noServerTagReports}`);
    expect(lines[ranAt + 2]).toBe(`       ${ran.message}`);
  });

  test.each([
    ['the generic message', 'cannot evaluate: no tag report from any container on the server side.'],
    ['no message', undefined],
  ])('keeps the note for %s', (_name, message) => {
    const r = { expectation: 'x', pass: false, evidence: [], note: 'noServerTagReports', message, severity: 'warn' } as unknown as Result;
    expect(linesOf([r])).toContain(`       note: ${NOTE_TEXT.noServerTagReports}`);
  });

  test('keeps the note of another kind, even with the idle message', () => {
    const message = `${SERVER_CONTAINER_IDLE_MESSAGE}, so x`;
    expect(message.startsWith(SERVER_CONTAINER_IDLE_MESSAGE)).toBe(true);
    const r = { expectation: 'x', pass: false, evidence: [], note: 'noTagReports', message, severity: 'warn' } as unknown as Result;
    expect(linesOf([r])).toContain(`       note: ${NOTE_TEXT.noTagReports}`);
  });
});

test('exceptions are listed in the summary with source, match count and expiry', () => {
  const records = { run: { id: 'run_1' }, hits: [], consentEpochs: [], flags: [], steps: [] } as unknown as RunRecords;
  const exceptions = [
    { check: 'possibleRealData' as const, host: 'shop.example.com', path: '/a', reason: 'r', until: '2027-01-31', source: 'config' as const, matches: 2, expired: false },
    { check: 'possibleRealData' as const, host: 'cdn.example.com', reason: 'r2', until: '2026-01-01', source: 'scenario' as const, matches: 0, expired: true },
  ];
  expect(buildSummary(records, [result(true)], 'p', exceptions).exceptions).toEqual(exceptions);
  expect(buildSummary(records, [result(true)], 'p').exceptions).toBeUndefined();
});

test('read-only summary counts blocked and in-page answered writes', () => {
  const records = {
    run: { id: 'run_1', readOnly: true }, hits: [], consentEpochs: [],
    flags: [{ kind: 'readOnlyBlocked', detail: 'Read-only mode blocked 2 request(s): POST localhost/api. Nothing was sent.' }],
    requests: [{ initiator: 'unload', method: 'POST', outcome: 'stubbed' }, { initiator: 'unload', method: 'GET', outcome: 'stubbed' }],
  } as unknown as RunRecords;
  const summary = buildSummary(records, [], 'p');
  expect(summary.readOnly).toEqual({ blocked: 2, answeredInPage: 1 });
  expect(formatSummary(summary)).toContain('Read-only: 2 writes blocked, 1 answered in the page.');
  expect(buildSummary({ ...records, flags: [], requests: [] }, [], 'p').readOnly).toEqual({ blocked: 0, answeredInPage: 0 });
  const malformed = { kind: 'readOnlyBlocked', detail: 'unrecognised format' } as RunRecords['flags'][number];
  expect(buildSummary({ ...records, flags: [...records.flags, malformed] }, [], 'p').readOnly?.blocked).toBe(3);
  expect(buildSummary({ ...records, run: { id: 'run_1' } } as unknown as RunRecords, [], 'p')).not.toHaveProperty('readOnly');
});
