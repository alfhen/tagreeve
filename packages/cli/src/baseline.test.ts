import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId, readRun, type Hit, type RunRecords } from '@tagreeve/core';
import { expect, test } from 'vitest';
import { parseCli, UsageError } from './args.ts';
import { hitShape } from '@tagreeve/expect';
import { baselineCommand, buildBaseline, compareBaseline, ShapeMerge, defaultBaselineName, insideBaselines, parseBaseline } from './baseline.ts';
import { main } from './main.ts';
import { formatSummary, type Summary } from './summary.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();

const state = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied' } as const;

function makeRun(events: string[], site = 'http://localhost:3000'): RunRecords {
  const runId = newId('run');
  const hits = events.map((event, i): Hit => ({
    type: 'hit', id: newId('hit'), runId, stepId: null, requestId: newId('request'), t: i, vendor: 'ga4', event,
    consent: { ...state, raw: { gcs: 'G100' } }, ids: { client_id: true }, page: `${site}/p?em=pw-fixture@example.com`, transport: 'GET', params: { em: 'pw-fixture@example.com' },
  }));
  return {
    run: {
      type: 'run', id: runId, recordSchemaVersion: 1, scenario: 's.yml', site, startedAt: 0, pingwrightVersion: '0.4.0',
      browser: { name: 'chromium', version: '1' }, networkMode: 'stub', gtmOverride: null, containerVersions: {}, identity: null,
    },
    steps: [], requests: [], responses: [], hits, dataLayerEvents: [], tagReports: [],
    consentEpochs: [{ type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 0, endT: null, source: 'test', label: 'undecided', state }],
    checkpoints: [], results: [], flags: [], collectorReports: [], invalidReports: [],
  } as unknown as RunRecords;
}

test('a baseline holds the host only and no value, URL or ID', () => {
  const text = JSON.stringify(buildBaseline(makeRun(['page_view', 'page_view']), true));
  expect(JSON.parse(text)).toMatchObject({ baselineSchemaVersion: 1, scenario: 's.yml', site: 'localhost', byPage: true });
  for (const leak of ['pw-fixture', 'hit_', 'http://', '3000']) expect(text).not.toContain(leak);
});

test('a --by-page baseline holds no token from the page path', () => {
  const token = 'Z2NwLXVzLWVhc3QxOjAxSFBXVEVTVDAwMDAwMDAx';
  const run = makeRun(['page_view']);
  run.hits[0]!.page = `http://localhost:3000/checkouts/cn/${token}`;
  expect(JSON.stringify(run.hits)).toContain(token);
  const text = JSON.stringify(buildBaseline(run, true));
  expect(text).not.toContain(token);
  expect(text).toContain('/checkouts/cn/*');
});

test('compareBaseline reports added keys as drift and counts as no drift', () => {
  const baseline = buildBaseline(makeRun(['page_view']), false);
  expect(compareBaseline(baseline, makeRun(['page_view'])).drift).toBe(false);
  const counted = compareBaseline(baseline, makeRun(['page_view', 'page_view']));
  expect(counted).toMatchObject({ drift: false, countChanges: 1 });
  const added = compareBaseline(baseline, makeRun(['page_view', 'add_to_cart']));
  expect(added).toMatchObject({ drift: true, added: 1, removed: 0 });
  expect(added.changes[0]).toContain('ga4 add_to_cart');
});

test('a different scenario or site is a warning and the compare goes on', () => {
  const baseline = buildBaseline(makeRun(['page_view']), false);
  const other = makeRun(['page_view'], 'http://example.com');
  other.run.scenario = 'other.yml';
  const result = compareBaseline(baseline, other);
  expect(result.drift).toBe(false);
  expect(result.warnings).toHaveLength(2);
});

test('parseBaseline rejects bad files without quoting them', () => {
  const secret = 'pw-secret-value';
  expect(() => parseBaseline('{nope', 'b.json')).toThrow('b.json is not valid JSON');
  expect(() => parseBaseline(JSON.stringify({ x: secret }), 'b.json')).toThrow('not a baseline file');
  expect(() => parseBaseline(JSON.stringify({ baselineSchemaVersion: 2 }), 'b.json')).toThrow('baselineSchemaVersion 2');
  const bad = JSON.stringify({ baselineSchemaVersion: 1, scenario: secret, site: 'h', byPage: false, keys: [{ key: {}, tuples: [] }] });
  try {
    parseBaseline(bad, 'b.json');
    expect.unreachable();
  } catch (error) {
    expect((error as Error).message).not.toContain(secret);
  }
});

test('the summary shows the Baseline block and a failing result on drift', () => {
  const summary: Summary = {
    runId: 'r', path: 'p', pass: true, ok: false, hits: {}, epochs: [], flags: [], results: [],
    baseline: { drift: true, added: 1, removed: 0, countChanges: 0, warnings: [], changes: ['added ga4 add_to_cart [epoch undecided]'] },
  };
  const text = formatSummary(summary);
  expect(text).toContain('Baseline: drift (1 added, 0 removed)');
  expect(text).toContain('added ga4 add_to_cart');
  expect(text).toContain('Result: fail (baseline drift)');
});

test('parses baseline save and run --baseline', () => {
  expect(parseCli(['baseline', 'save', 'r.jsonl', 'b.json', '--by-page'])).toEqual({ command: 'baseline', input: 'r.jsonl', output: 'b.json', byPage: true });
  expect(() => parseCli(['baseline', 'r.jsonl', 'b.json'])).toThrow(UsageError);
  expect(parseCli(['baseline', 'save', 'r.jsonl'])).toEqual({ command: 'baseline', input: 'r.jsonl', byPage: false });
  expect(() => parseCli(['baseline', 'save'])).toThrow(UsageError);
  expect(() => parseCli(['baseline', 'save', 'r.jsonl', 'b.json', 'c.json'])).toThrow(UsageError);
  expect(parseCli(['run', 's.yml', '--site', 'http://localhost:1', '--baseline', 'b.json'])).toMatchObject({ baseline: 'b.json' });
  expect(parseCli(['suite', 'd', '--site', 'http://localhost:1', '--baseline', 'dir'])).toMatchObject({ baseline: 'dir' });
});

test('run exits 2 for a missing or invalid baseline before the browser launches', async () => {
  const dir = await tempDir('pw-baseline-');
  const scenario = join(dir, 's.yml');
  await writeFile(scenario, 'start: /\nsteps: []\n');
  const bad = join(dir, 'bad.json');
  await writeFile(bad, '{"baselineSchemaVersion": 1, "x": "pw-secret-value"}');
  for (const file of [join(dir, 'missing.json'), bad]) {
    const err: string[] = [];
    const code = await main(['run', scenario, '--site', 'http://localhost:1', '--baseline', file], { stdout: () => {}, stderr: (t) => err.push(t) });
    expect(code).toBe(2);
    expect(err.join('')).not.toContain('pw-secret-value');
    expect(err.join('')).toContain(file);
  }
});

test('baseline save writes a sorted file and exits 2 for a missing run', async () => {
  const dir = await tempDir('pw-baseline-');
  const err: string[] = [];
  expect(await main(['baseline', 'save', join(dir, 'none.jsonl'), join(dir, 'b.json')], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
  expect(err.join('')).toContain('none.jsonl');
  const run = makeRun(['b_event', 'a_event']);
  const path = join(dir, 'run.jsonl');
  await writeFile(path, [run.run, ...run.consentEpochs, ...run.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const out: string[] = [];
  expect(await main(['baseline', 'save', path, join(dir, 'b.json')], { stdout: (t) => out.push(t), stderr: () => {} })).toBe(0);
  const file = JSON.parse(await readFile(join(dir, 'b.json'), 'utf8')) as { keys: { key: { event: string } }[] };
  expect(file.keys.map((k) => k.key.event)).toEqual(['a_event', 'b_event']);
  expect(out.join('')).toContain('2 keys, 2 hits');
});

test('baseline save refuses a record with mutatePushes, also as a second record, and writes no file', async () => {
  const dir = await tempDir('pw-baseline-');
  const write = async (name: string, mutatedPushes?: number) => {
    const run = makeRun(['a_event']);
    if (mutatedPushes !== undefined) run.run.mutatedPushes = mutatedPushes;
    const path = join(dir, name);
    await writeFile(path, [run.run, ...run.consentEpochs, ...run.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
    return path;
  };
  const plain = await write('plain.jsonl');
  for (const [name, args] of [['one', [await write('zero.jsonl', 0), join(dir, 'a.json')]], ['one changed', [await write('one.jsonl', 1), join(dir, 'b.json')]], ['second', [plain, join(dir, 'c.json'), '--with', await write('two.jsonl', 3)]]] as const) {
    const err: string[] = [];
    expect(await main(['baseline', 'save', ...args], { stdout: () => {}, stderr: (t) => err.push(t) }), name).toBe(2);
    expect(err.join('')).toContain('mutatePushes step');
    expect(await readdir(dir)).not.toContain(args[1]!.split('/').pop());
  }
  expect(await main(['baseline', 'save', plain, join(dir, 'ok.json')], { stdout: () => {}, stderr: () => {} })).toBe(0);
});

// Intent: docs/plan-0.16.0.md C160 (issue #1902), baseline: a load that never reached the proxy shows only against a reference.
function withContainer(destination: number, error?: 'exited'): RunRecords {
  const records = makeRun(['page_view']);
  records.run.serverContainer = { image: 'img', startedAt: 0, requests: 0, passThrough: { serverjs: 1, config: 1, destination }, refused: 0, unlinked: 0, ...(error && { error }) };
  return records;
}

async function writeRecord(dir: string, name: string, records: RunRecords): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, [records.run, ...records.consentEpochs, ...records.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  return path;
}

test('baseline save keeps the destination count only when every record ran a container and all agree', async () => {
  const dir = await tempDir('pw-baseline-');
  const two = await writeRecord(dir, 'two.jsonl', withContainer(2));
  const twoAgain = await writeRecord(dir, 'two-again.jsonl', withContainer(2));
  const one = await writeRecord(dir, 'one.jsonl', withContainer(1));
  const none = await writeRecord(dir, 'none.jsonl', makeRun(['page_view']));
  const save = async (name: string, ...paths: string[]) => {
    const err: string[] = [];
    const out = join(dir, name);
    expect(await main(['baseline', 'save', paths[0]!, out, ...paths.slice(1).flatMap((p) => ['--with', p])], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(0);
    return { file: JSON.parse(await readFile(out, 'utf8')) as { serverContainer?: { destination: number } }, err: err.join('') };
  };
  expect((await save('a.json', two, twoAgain)).file.serverContainer).toEqual({ destination: 2 });
  expect((await save('b.json', two)).file.serverContainer).toEqual({ destination: 2 });
  const differ = await save('c.json', two, one);
  expect(differ.file.serverContainer).toBeUndefined();
  expect(differ.err).toContain("The records differ in the server container's destination loads (1, 2); the baseline keeps none.");
  const mixed = await save('d.json', two, none);
  expect(mixed.file.serverContainer).toBeUndefined();
  expect(mixed.err).toContain('Not every record ran a server container');
  const noContainer = await save('e.json', none);
  expect(noContainer.file.serverContainer).toBeUndefined();
  expect(noContainer.err).not.toContain('server container');
});

test('a run whose container asked Google for fewer destinations warns, carries both counts, and is not drift', () => {
  const baseline = buildBaseline(withContainer(2), false, undefined, 2);
  const lower = compareBaseline(baseline, withContainer(1));
  expect(lower).toMatchObject({ drift: false, serverContainer: { destination: { run: 1, baseline: 2 } } });
  expect(lower.warnings).toContain("The server container asked Google for 1 destination; the baseline's records asked for 2.");
  for (const run of [withContainer(2), withContainer(3), withContainer(0, 'exited'), makeRun(['page_view'])]) {
    const same = compareBaseline(baseline, run);
    expect(same.serverContainer).toBeUndefined();
    expect(same.warnings.join(' ')).not.toContain('asked Google');
  }
  expect(compareBaseline(buildBaseline(withContainer(2), false), withContainer(1)).serverContainer).toBeUndefined();
});

test('parseBaseline reads a file with and without the destination count and rejects a bad one', () => {
  const file = buildBaseline(withContainer(2), false, undefined, 2);
  expect(parseBaseline(JSON.stringify(file), 'b.json').serverContainer).toEqual({ destination: 2 });
  expect(parseBaseline(JSON.stringify(buildBaseline(makeRun(['page_view']), false)), 'b.json').serverContainer).toBeUndefined();
  for (const bad of [{ destination: '2' }, { destination: -1 }, { destination: 1.5 }, 3]) {
    expect(() => parseBaseline(JSON.stringify({ ...file, serverContainer: bad }), 'b.json')).toThrow('invalid serverContainer section');
  }
});

function runWithEpochs(hits: Array<{ t: number }>, labels: string[]): RunRecords {
  const run = makeRun([]);
  run.consentEpochs = labels.map((label, i) => ({ ...run.consentEpochs[0]!, id: newId('consentEpoch'), startT: i * 100, label })) as RunRecords['consentEpochs'];
  const template = makeRun(['x']).hits[0]!;
  run.hits = hits.map((h): Hit => ({ ...template, id: newId('hit'), runId: run.run.id, t: h.t, vendor: 'meta', event: 'PageView' }));
  return run;
}

test('the scenario names compare without .yml or .yaml', () => {
  const baseline = buildBaseline(makeRun(['page_view']), false);
  for (const name of ['s', 's.yaml']) {
    const run = makeRun(['page_view']);
    run.run.scenario = name;
    expect(compareBaseline(baseline, run).warnings).toEqual([]);
  }
  const other = makeRun(['page_view']);
  other.run.scenario = 'other';
  expect(compareBaseline(baseline, other).warnings).toHaveLength(1);
});

test('two tuples with the same count change are two count changes', () => {
  const shaped = (n: number) => {
    const run = makeRun(Array.from({ length: n * 2 }, () => 'a'));
    run.hits.forEach((h, i) => { if (i % 2) h.ids = {}; });
    return run;
  };
  const result = compareBaseline(buildBaseline(shaped(1), false), shaped(2));
  expect(result).toMatchObject({ drift: false, countChanges: 2 });
  expect(result.changes).toHaveLength(2);
  const added = compareBaseline(buildBaseline(makeRun([]), false), makeRun(['a', 'b']));
  expect(added.added).toBe(2);
});

test('two tuples of one new key are two added tuples', () => {
  const run = makeRun(['a', 'a']);
  run.hits[1]!.ids = {};
  const result = compareBaseline(buildBaseline(makeRun([]), false), run);
  expect(result.added).toBe(2);
  expect(result.changes).toHaveLength(2);
});

test('a baseline with sorted keys compares the same', () => {
  const baseline = buildBaseline(makeRun(['page_view']), false);
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, sort(x)])) : v;
  const sorted = sort(baseline) as typeof baseline;
  expect(Object.keys(sorted)).not.toEqual(Object.keys(baseline));
  expect(compareBaseline(sorted, makeRun(['page_view']))).toMatchObject({ drift: false, added: 0, removed: 0, countChanges: 0 });
});

test('a hit that moved across one consent answer is a warning and no drift', () => {
  const labels = ['undecided', 'granted'];
  const result = compareBaseline(buildBaseline(runWithEpochs([{ t: 10 }], labels), false), runWithEpochs([{ t: 150 }], labels));
  expect(result).toMatchObject({ drift: false, added: 0, removed: 0 });
  expect(result.warnings).toEqual(['moved meta PageView from undecided to granted. This is not drift.']);
  const back = compareBaseline(buildBaseline(runWithEpochs([{ t: 150 }], labels), false), runWithEpochs([{ t: 10 }], labels));
  expect(back.drift).toBe(false);
  expect(back.warnings[0]).toContain('from granted to undecided');
  expect(back.warnings[0]).toContain('before the consent answer');
});

test('a changed total or a move across two answers is drift', () => {
  const labels = ['undecided', 'granted', 'denied'];
  const base = buildBaseline(runWithEpochs([{ t: 10 }, { t: 150 }], labels), false);
  expect(compareBaseline(base, runWithEpochs([{ t: 150 }], labels)).drift).toBe(true);
  const skip = compareBaseline(buildBaseline(runWithEpochs([{ t: 10 }], labels), false), runWithEpochs([{ t: 250 }], labels));
  expect(skip.drift).toBe(true);
  expect(skip.warnings).toEqual([]);
});

test('a baseline does not drift when only the time of a linked server hit changes within its via epoch', () => {
  const labels = ['undecided', 'granted', 'denied', 'undecided'];
  const withServer = (serverT: number): RunRecords => {
    const run = runWithEpochs([{ t: 150 }], labels);
    const pixel = run.hits[0]!;
    const request = { type: 'request', id: newId('request'), runId: run.run.id, captured: 'serverContainer' } as unknown as RunRecords['requests'][number];
    run.requests = [request];
    run.hits.push({ ...pixel, id: newId('hit'), requestId: request.id, vendor: 'meta-capi', t: serverT, via: { hitId: pixel.id, by: 'eventId', confidence: 'exact' } });
    return run;
  };
  expect(withServer(350).consentEpochs.find((e) => e.startT === 300)!.label).toBe('undecided');
  const result = compareBaseline(buildBaseline(withServer(160), false), withServer(350));
  expect(result).toMatchObject({ drift: false, added: 0, removed: 0, countChanges: 0 });
  expect(result.warnings).toEqual([]);
});

test('the compare output holds no email, hash or cookie value, with a moved hit and a new tuple', () => {
  const email = 'pw-fixture@example.com';
  const hash = 'c57ca7ee07d1c5f5e3c2b5e993e9863c0677fd15765ffa52e86946c4f512dfa6';
  const cookie = 'pw-fixture-cookie-value';
  const secrets = [email, encodeURIComponent(email), hash, cookie];
  const labels = ['undecided', 'granted'];
  const withSecrets = (t: number): RunRecords => {
    const run = runWithEpochs([{ t }], labels);
    const hit = run.hits[0]!;
    hit.page = `http://localhost:3000/a?em=${email}&h=${hash}`;
    hit.params = { em: email, enc: encodeURIComponent(email), hash, ck: cookie };
    return run;
  };
  const before = withSecrets(10);
  const after = withSecrets(150);
  after.hits.push({ ...after.hits[0]!, id: newId('hit'), t: 160, vendor: 'ga4', event: 'add_to_cart' });
  const input = JSON.stringify([before.hits, after.hits]);
  for (const secret of secrets) expect(input).toContain(secret);

  const result = compareBaseline(buildBaseline(before, true), after);
  expect(result.warnings.some((w) => w.startsWith('moved meta PageView from undecided to granted on page /a'))).toBe(true);
  expect(result.changes.some((c) => c.startsWith('added ga4 add_to_cart'))).toBe(true);
  const output = JSON.stringify(result);
  for (const secret of secrets) expect(output).not.toContain(secret);
});

function named(extra: Partial<RunRecords['run']>): RunRecords['run'] {
  return { ...makeRun([]).run, recordSchemaVersion: 4, scenario: 'checkout', ...extra };
}

test('defaultBaselineName: no store, a store, published, workspace', () => {
  expect(defaultBaselineName(named({}))).toBe('checkout.json');
  expect(defaultBaselineName(named({ scenario: 'checkout.yml' }))).toBe('checkout.json');
  expect(defaultBaselineName(named({ store: 'se' }))).toBe('checkout.se.json');
  expect(defaultBaselineName(named({ store: 'se', variant: 'published' }))).toBe('checkout.se.json');
  expect(defaultBaselineName(named({ variant: 'published' }))).toBe('checkout.json');
  expect(defaultBaselineName(named({ store: 'se', variant: 'workspace' }))).toBe('checkout.se.workspace.json');
  expect(defaultBaselineName(named({ variant: 'workspace' }))).toBe('checkout.workspace.json');
});

test('defaultBaselineName refuses names that could leave the folder', () => {
  for (const scenario of ['../../x', 'a/b', 'a\\b', '..', '.hidden', 'a\0b']) {
    expect(() => defaultBaselineName(named({ scenario }))).toThrow('Give the baseline path');
  }
  expect(() => defaultBaselineName(named({ store: '../s' }))).toThrow('Give the baseline path');
  expect(() => defaultBaselineName(named({ store: 'a/b' }))).toThrow('Give the baseline path');
  expect(() => defaultBaselineName(named({ variant: 'v/w' }))).toThrow('Give the baseline path');
  expect(() => defaultBaselineName(named({ variant: 'Bad' }))).toThrow('Give the baseline path');
  expect(defaultBaselineName(named({ scenario: 'checkout.yml', store: 'eu', variant: 'workspace' }))).toBe('checkout.eu.workspace.json');
});

test('baseline save with a crafted scenario name exits 2 and writes nothing outside the folder', async () => {
  const root = await tempDir('pw-baseline-');
  const work = join(root, 'work');
  await mkdir(work);
  const record = join(work, 'run.jsonl');
  const records = makeRun(['page_view']);
  records.run.scenario = '../../escape';
  await writeFile(record, [records.run, ...records.consentEpochs, ...records.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  expect((await readRun(record)).run.scenario).toBe('../../escape');
  const before = process.cwd();
  process.chdir(work);
  try {
    const err: string[] = [];
    expect(await main(['baseline', 'save', record], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
    expect(err.join('')).toContain('Give the baseline path');
    expect(err.join('')).not.toContain('escape');
    expect(await readdir(root)).toEqual(['work']);
    expect(await readdir(work)).toEqual(['run.jsonl']);
  } finally {
    process.chdir(before);
  }
});

test('defaultBaselineName puts a consent cell under consent/<state>/ with the plain name', () => {
  expect(defaultBaselineName(named({ consentCell: 'reject' }))).toBe('consent/reject/checkout.json');
  expect(defaultBaselineName(named({ consentCell: 'accept' }))).toBe('consent/accept/checkout.json');
  expect(defaultBaselineName(named({ store: 'se', consentCell: 'reject', variant: 'workspace' }))).toBe('consent/reject/checkout.se.workspace.json');
  expect(defaultBaselineName(named({ scenario: 'a.yml', consentCell: 'reject', variant: 'ws' }))).toBe('consent/reject/a.ws.json');
  expect(defaultBaselineName(named({ consentCell: 'reject', variant: 'published' }))).toBe('consent/reject/checkout.json');
  expect(defaultBaselineName(named({ store: 'se', variant: 'workspace' }))).toBe('checkout.se.workspace.json');
  expect(defaultBaselineName(named({}))).toBe('checkout.json');
  expect(() => defaultBaselineName(named({ consentCell: '../x' as 'reject' }))).toThrow('Give the baseline path');
});

test('plain names are the same as on main, including reject and accept', () => {
  expect(defaultBaselineName(named({ scenario: 'reject.yml' }))).toBe('reject.json');
  expect(defaultBaselineName(named({ scenario: 'accept.yml' }))).toBe('accept.json');
  expect(defaultBaselineName(named({ scenario: 'a.reject.ws.yml' }))).toBe('a.reject.ws.json');
  expect(defaultBaselineName(named({ store: 'reject', variant: 'none' }))).toBe('checkout.reject.none.json');
  expect(defaultBaselineName(named({ scenario: 'reject.yml', consentCell: 'reject' }))).toBe('consent/reject/reject.json');
});

test('a cell path stays inside tagreeve/baselines', () => {
  for (const consentCell of ['reject', 'accept'] as const) {
    expect(insideBaselines(join('tagreeve/baselines', defaultBaselineName(named({ consentCell, store: 'se', variant: 'ws' }))))).toBe(true);
  }
});

test('baseline save of a consent cell record writes tagreeve/baselines/consent/<state>/<name>.json', async () => {
  const root = await tempDir('pw-baseline-');
  const record = join(root, 'run.jsonl');
  const records = makeRun(['page_view']);
  records.run.scenario = 'checkout';
  records.run.consentCell = 'reject';
  await writeFile(record, [records.run, ...records.consentEpochs, ...records.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const before = process.cwd();
  process.chdir(root);
  try {
    const code = await baselineCommand({ command: 'baseline', input: record, byPage: false }, { stdout: () => undefined, stderr: () => undefined });
    expect(code).toBe(0);
    expect(JSON.parse(await readFile(join(root, 'tagreeve/baselines/consent/reject/checkout.json'), 'utf8'))).toMatchObject({ scenario: 'checkout' });
    expect(await readdir(join(root, 'tagreeve/baselines'))).toEqual(['consent']);
  } finally {
    process.chdir(before);
  }
});

test('a suite cell record of schema version 3 has no store, so it needs an explicit path', () => {
  expect(() => defaultBaselineName(named({ recordSchemaVersion: 3, variant: 'published' }))).toThrow('Give the baseline path');
  expect(defaultBaselineName(named({ recordSchemaVersion: 3 }))).toBe('checkout.json');
});

test('baseline save with one path writes tagreeve/baselines/<name> and makes the folder', async () => {
  const root = await tempDir('pw-baseline-');
  const record = join(root, 'run.jsonl');
  const records = makeRun(['page_view']);
  await writeFile(record, [records.run, ...records.consentEpochs, ...records.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const before = process.cwd();
  process.chdir(root);
  try {
    const stdout: string[] = [];
    const code = await baselineCommand({ command: 'baseline', input: record, byPage: false }, { stdout: (t) => void stdout.push(t), stderr: () => undefined });
    expect(code).toBe(0);
    expect(stdout.join('')).toContain('Baseline tagreeve/baselines/s.json:');
    expect(JSON.parse(await readFile(join(root, 'tagreeve/baselines/s.json'), 'utf8'))).toMatchObject({ baselineSchemaVersion: 1, scenario: 's.yml' });
  } finally {
    process.chdir(before);
  }
});

test('baseline save with a path in a missing folder makes the folder', async () => {
  const dir = await tempDir('pw-baseline-');
  const run = makeRun(['a_event']);
  const path = join(dir, 'run.jsonl');
  await writeFile(path, [run.run, ...run.consentEpochs, ...run.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  expect(await main(['baseline', 'save', path, join(dir, 'x', 'y', 'b.json')], { stdout: () => {}, stderr: () => {} })).toBe(0);
  expect(JSON.parse(await readFile(join(dir, 'x', 'y', 'b.json'), 'utf8'))).toMatchObject({ scenario: 's.yml' });
});

test('baseline save exits 2 with a short message when the folder cannot be made', async () => {
  const dir = await tempDir('pw-baseline-');
  const run = makeRun(['a_event']);
  const path = join(dir, 'run.jsonl');
  await writeFile(path, [run.run, ...run.consentEpochs, ...run.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  await writeFile(join(dir, 'file'), '');
  const err: string[] = [];
  expect(await main(['baseline', 'save', path, join(dir, 'file', 'b.json')], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
  expect(err.join('')).toContain('Cannot make the folder for');
  expect(err.join('')).not.toMatch(/E[A-Z]+: .*(open|mkdir) '/);
});

test('baseline save with a relative path shows the relative path and no tmpdir prefix when the folder cannot be made', async () => {
  const root = await tempDir('pw-baseline-');
  const run = makeRun(['a_event']);
  const path = join(root, 'run.jsonl');
  await writeFile(path, [run.run, ...run.consentEpochs, ...run.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  await writeFile(join(root, 'file'), '');
  const before = process.cwd();
  process.chdir(root);
  try {
    const err: string[] = [];
    expect(await main(['baseline', 'save', path, 'file/b.json'], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
    const text = err.join('');
    expect(text).toContain('Cannot make the folder for file/b.json: ');
    expect(text).not.toContain(root);
    expect(text).not.toContain(tmpdir());
    expect(text).not.toMatch(/E[A-Z]+: .*(open|mkdir) '/);
  } finally {
    process.chdir(before);
  }
});

test('readBaseline marks a missing file by its errno code, not by its message', async () => {
  const dir = await tempDir('pw-baseline-');
  const { readBaseline } = await import('./baseline.ts');
  await expect(readBaseline(join(dir, 'ENOENT.json'))).rejects.toMatchObject({ code: 'missing' });
  await writeFile(join(dir, 'bad.json'), '{bad');
  await expect(readBaseline(join(dir, 'bad.json'))).rejects.toMatchObject({ code: 'invalid' });
});

function pushTo(run: RunRecords, item: Record<string, unknown>, id: string): void {
  run.dataLayerEvents.push({
    type: 'dataLayerEvent', id, runId: run.run.id, stepId: null, t: 1, event: String(item.event), gtmUniqueEventId: null,
    args: [item], isConsentCommand: false, frame: { main: true, n: 0 },
  } as never);
}

test('a baseline holds masked push shapes and no pushed value', () => {
  const run = makeRun(['page_view']);
  pushTo(run, { event: 'purchase', value: 25.5, extra: { 'fake.person@example.test': 'pw-secret-value' } }, 'dle_1');
  const baseline = buildBaseline(run, false);
  expect(baseline.dataLayer).toEqual([
    {
      epoch: 'undecided', event: 'purchase', kind: 'object', frame: 'main',
      paths: [{ path: 'event', types: ['string'], classes: ['text'] }, { path: 'extra.(other)', types: ['string'], classes: ['text'] }, { path: 'value', types: ['number'] }],
    },
  ]);
  const text = JSON.stringify(baseline);
  for (const leak of ['25.5', 'fake.person', 'pw-secret-value']) expect(text).not.toContain(leak);
});

test('push drift is a warning and never drift', () => {
  const saved = makeRun(['page_view']);
  pushTo(saved, { event: 'purchase', value: 1, gone: 'x' }, 'dle_1');
  const baseline = parseBaseline(JSON.stringify(buildBaseline(saved, false)), 'b.json');
  const now = makeRun(['page_view']);
  pushTo(now, { event: 'purchase', value: 'one' }, 'dle_2');
  pushTo(now, { event: 'view_item' }, 'dle_3');
  const summary = compareBaseline(baseline, now);
  expect(summary.drift).toBe(false);
  expect(summary.warnings).toEqual(
    expect.arrayContaining([
      'dataLayer new event view_item [epoch undecided, frame main, kind object]',
      'dataLayer missing path gone (string) in purchase [epoch undecided, frame main, kind object]',
      'dataLayer type change value: number -> string in purchase [epoch undecided, frame main, kind object]',
    ]),
  );
});

test('a baseline from 0.6.0-rc.1 has no push shapes, loads and says pushes are not compared', () => {
  const rc1 = { baselineSchemaVersion: 1, scenario: 's.yml', site: 'localhost', byPage: false, keys: buildBaseline(makeRun(['page_view']), false).keys };
  const baseline = parseBaseline(JSON.stringify(rc1), 'rc1.json');
  expect(baseline.dataLayer).toBeUndefined();
  const summary = compareBaseline(baseline, makeRun(['page_view']));
  expect(summary.drift).toBe(false);
  expect(summary.warnings.some((w) => w.startsWith('dataLayer pushes not compared'))).toBe(true);
});

test('a baseline with a malformed dataLayer section is invalid and the message does not quote it', () => {
  const file = { ...buildBaseline(makeRun(['page_view']), false), dataLayer: [{ epoch: 'x', event: 'pw-secret-value', frame: 'sideways', paths: [] }] };
  expect(JSON.stringify(file)).toContain('pw-secret-value');
  expect(() => parseBaseline(JSON.stringify(file), 'b.json')).toThrow(/^b\.json has an invalid dataLayer section$/);
});

test('defaultBaselineName names the key that cannot make a file name, and no value', () => {
  const secret = 'pw-secret-value';
  const cases: [string, Record<string, string>][] = [
    ['scenario', { scenario: `a/${secret}` }],
    ['store', { store: `../${secret}` }],
    ['variant', { variant: `Bad${secret}` }],
  ];
  for (const [key, fields] of cases) {
    let message = '';
    try {
      defaultBaselineName(named(fields));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`The ${key} in this record`);
    expect(message).not.toContain(secret);
  }
});

test('baseline save with one path puts the record path in front of a refusal', async () => {
  const root = await tempDir('pw-baseline-');
  const record = join(root, 'run.jsonl');
  const records = makeRun(['page_view']);
  records.run.store = '../pw-secret-value';
  await writeFile(record, [records.run, ...records.consentEpochs, ...records.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const err: string[] = [];
  expect(await main(['baseline', 'save', record], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
  expect(err.join('')).toContain(`${record}: The store in this record`);
  expect(err.join('')).not.toContain('pw-secret-value');
});

test('baseline save with one path puts the record path in front of the suite-record refusal', async () => {
  const root = await tempDir('pw-baseline-');
  const record = join(root, 'run.jsonl');
  const records = makeRun(['page_view']);
  records.run.recordSchemaVersion = 3;
  records.run.variant = 'published';
  await writeFile(record, [records.run, ...records.consentEpochs, ...records.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const read = (await readRun(record)).run;
  expect(read.recordSchemaVersion).toBe(3);
  expect(read.variant).toBe('published');
  const err: string[] = [];
  expect(await main(['baseline', 'save', record], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
  expect(err.join('')).toContain(`${record}: This record is from a suite`);
});

test('insideBaselines accepts a file in tagreeve/baselines only', () => {
  expect(insideBaselines('tagreeve/baselines/x.json')).toBe(true);
  expect(insideBaselines('tagreeve/baselines')).toBe(false);
  expect(insideBaselines('tagreeve/x.json')).toBe(false);
  expect(insideBaselines('tagreeve/baselines/../x.json')).toBe(false);
  expect(insideBaselines('/etc/x.json')).toBe(false);
});

test('baseline save with one path wraps a failing folder or write', async () => {
  const root = await tempDir('pw-baseline-');
  const record = join(root, 'run.jsonl');
  const records = makeRun(['page_view']);
  await writeFile(record, [records.run, ...records.consentEpochs, ...records.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const before = process.cwd();
  process.chdir(root);
  try {
    await mkdir('tagreeve');
    await writeFile('tagreeve/baselines', '');
    const err: string[] = [];
    expect(await main(['baseline', 'save', record], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
    expect(err.join('')).toContain('Cannot make the folder for tagreeve/baselines/s.json: ');
    expect(err.join('')).not.toContain('EEXIST:');
    const dirOut = join(root, 'out');
    await mkdir(dirOut);
    err.length = 0;
    expect(await main(['baseline', 'save', record, dirOut], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
    expect(err.join('')).toContain(`Cannot write ${dirOut}: EISDIR`);
    expect(err.join('')).not.toContain('EISDIR:');
  } finally {
    process.chdir(before);
  }
});

function pushGtagPurchase(run: RunRecords): void {
  run.dataLayerEvents.push({
    type: 'dataLayerEvent', id: 'dle_9', runId: run.run.id, stepId: null, t: 1, event: 'purchase', gtmUniqueEventId: null,
    args: ['event', 'purchase', { value: 1 }], isConsentCommand: false, frame: { main: true, n: 0 },
  } as never);
}

test('a baseline saved by 0.6.0-rc.2 has no kind, compares with kinds merged and warns once', () => {
  const saved = makeRun(['page_view']);
  pushTo(saved, { event: 'purchase', value: 1 }, 'dle_1');
  const file = buildBaseline(saved, false);
  const rc2 = { ...file, dataLayer: file.dataLayer!.map((g) => ({ epoch: g.epoch, event: g.event, frame: g.frame, paths: g.paths })) };
  expect(JSON.stringify(rc2)).not.toContain('"kind"');
  const baseline = parseBaseline(JSON.stringify(rc2), 'rc2.json');
  const notice = 'dataLayer push kinds not compared: the baseline was saved by 0.6.0-rc.2. Save it again to compare them.';
  expect(compareBaseline(baseline, saved).warnings).toEqual([notice]);
  const now = makeRun(['page_view']);
  pushGtagPurchase(now);
  const summary = compareBaseline(baseline, now);
  expect(summary.drift).toBe(false);
  expect(summary.warnings.filter((w) => w === notice)).toHaveLength(1);
  expect(summary.warnings.some((w) => w.includes('new event') || w.includes('removed event') || w.includes('kind changed'))).toBe(false);
});

test('a baseline push group with an unknown kind is invalid', () => {
  const file = { ...buildBaseline(makeRun(['page_view']), false), dataLayer: [{ epoch: 'x', event: 'e', kind: 'array', frame: 'main', paths: [] }] };
  expect(() => parseBaseline(JSON.stringify(file), 'b.json')).toThrow('invalid dataLayer section');
});

test('a gtag purchase against an object purchase baseline pairs and warns', () => {
  const saved = makeRun(['page_view']);
  pushTo(saved, { event: 'purchase', value: 1 }, 'dle_1');
  const baseline = parseBaseline(JSON.stringify(buildBaseline(saved, false)), 'b.json');
  const now = makeRun(['page_view']);
  pushGtagPurchase(now);
  const warnings = compareBaseline(baseline, now).warnings;
  expect(warnings).toContain('dataLayer push kind changed: purchase');
  expect(warnings.some((w) => w.startsWith('dataLayer new event') || w.startsWith('dataLayer removed event'))).toBe(false);
});

test('a baseline with checkout_completed against a run with purchase and the same paths has no dataLayer warning', () => {
  const saved = makeRun(['page_view']);
  pushTo(saved, { event: 'checkout_completed', value: 1 }, 'dle_1');
  const baseline = parseBaseline(JSON.stringify(buildBaseline(saved, false)), 'b.json');
  expect(baseline.dataLayer?.map((g) => g.event)).toEqual(['checkout_completed']);
  const now = makeRun(['page_view']);
  pushTo(now, { event: 'purchase', value: 1 }, 'dle_2');
  expect(now.dataLayerEvents.map((e) => e.event)).toEqual(['purchase']);
  expect(compareBaseline(baseline, now).warnings.filter((w) => w.startsWith('dataLayer'))).toEqual([]);
});

test('a joined kind change names the baseline event it was recorded as', () => {
  const saved = makeRun(['page_view']);
  pushTo(saved, { event: 'checkout_completed', value: 1 }, 'dle_1');
  const baseline = parseBaseline(JSON.stringify(buildBaseline(saved, false)), 'b.json');
  expect(baseline.dataLayer!.map((g) => [g.event, g.kind])).toEqual([['checkout_completed', 'object']]);
  const now = makeRun(['page_view']);
  pushGtagPurchase(now);
  expect(compareBaseline(baseline, now).warnings).toContain('dataLayer push kind changed: purchase (renamed from checkout_completed)');
});

test('a baseline with one kinded and one unkinded push group is refused', () => {
  const saved = makeRun(['page_view']);
  pushTo(saved, { event: 'purchase', value: 1 }, 'dle_1');
  pushTo(saved, { event: 'signup', value: 1 }, 'dle_2');
  const file = buildBaseline(saved, false);
  const [first, ...rest] = file.dataLayer!;
  expect(rest.length).toBeGreaterThan(0);
  const unkinded = { epoch: first!.epoch, event: first!.event, frame: first!.frame, paths: first!.paths };
  const mixed = { ...file, dataLayer: [unkinded, ...rest] };
  expect(() => parseBaseline(JSON.stringify(mixed), 'b.json')).toThrow(/^b\.json has an invalid dataLayer section$/);
});

test('a baseline with no dataLayer section warns it was saved before 0.6.0-rc.2', () => {
  const old = { baselineSchemaVersion: 1, scenario: 's.yml', site: 'localhost', byPage: false, keys: buildBaseline(makeRun(['page_view']), false).keys };
  const summary = compareBaseline(parseBaseline(JSON.stringify(old), 'old.json'), makeRun(['page_view']));
  const warning = summary.warnings.find((w) => w.startsWith('dataLayer pushes not compared'))!;
  expect(warning).toContain('saved before 0.6.0-rc.2');
  expect(warning).not.toContain('rc.1');
});

function gcdRun(gcd: string): RunRecords {
  const run = makeRun(['view_product']);
  run.hits[0]!.consent = { ...state, raw: { gcs: 'G100', gcd } };
  run.consentEpochs[0]!.label = 'denied';
  return run;
}

test('a gcd default or update letter is not drift, in both directions', () => {
  const p = '13p3p3p2p5l1';
  const q = '13q3q3q2q5l1';
  const warning = (from: string, to: string) => [`gcd letters changed for ga4 view_product [epoch denied]: ${from} -> ${to} (same consent state). This is not drift.`];
  const forward = compareBaseline(buildBaseline(gcdRun(p), false), gcdRun(q));
  expect(forward).toMatchObject({ drift: false, added: 0, removed: 0, countChanges: 0, warnings: warning(p, q) });
  const back = compareBaseline(buildBaseline(gcdRun(q), false), gcdRun(p));
  expect(back).toMatchObject({ drift: false, added: 0, removed: 0, countChanges: 0, warnings: warning(q, p) });
});

function gcdHits(gcds: string[]): RunRecords {
  const run = makeRun(gcds.map(() => 'view_product'));
  run.hits.forEach((h, i) => {
    h.consent = { ...state, raw: { gcs: 'G100', gcd: gcds[i]! } };
  });
  run.consentEpochs[0]!.label = 'denied';
  return run;
}

test('a gcd split with a count change is not drift, for both shapes', () => {
  const p = '13p3p3p2p5l1';
  const q = '13q3q3q2q5l1';
  const warning = [`gcd letters changed for ga4 view_product [epoch denied]: ${p} -> ${q} (same consent state). This is not drift.`];
  const shapes = [
    [[p, p], [p, q, q, q]],
    [[p, p, q], [q, q]],
  ] as const;
  for (const [base, run] of shapes) {
    const result = compareBaseline(buildBaseline(gcdHits([...base]), false), gcdHits([...run]));
    expect(result).toMatchObject({ drift: false, added: 0, removed: 0, countChanges: 2, warnings: warning });
    expect(result.changes.filter((c) => c.startsWith('count '))).toHaveLength(2);
    for (const c of result.changes.filter((c) => c.startsWith('count '))) expect(c).toMatch(/ \(not drift\)$/);
  }
});

test('a gcd split into two new tuples is not drift', () => {
  const p = '13p3p3p2p5l1';
  const q = '13q3q3q2q5l1';
  const r = '13p3q3q2q5l1';
  const result = compareBaseline(buildBaseline(gcdHits([p]), false), gcdHits([q, r]));
  expect(result).toMatchObject({ drift: false, added: 0, removed: 0, countChanges: 1 });
  expect(result.warnings).toHaveLength(1);
  expect([q, r].map((to) => `gcd letters changed for ga4 view_product [epoch denied]: ${p} -> ${to} (same consent state). This is not drift.`)).toContain(result.warnings[0]);
  const counts = result.changes.filter((c) => c.startsWith('count '));
  expect(counts).toHaveLength(1);
  expect(counts[0]).toMatch(/ \(not drift\)$/);
});

test('a gcd change from p to t is still drift and gives no gcd-letters warning', () => {
  const result = compareBaseline(buildBaseline(gcdRun('13p3p3p2p5l1'), false), gcdRun('13t3p3p2p5l1'));
  expect(result).toMatchObject({ drift: true, added: 1, removed: 1 });
  expect(result.warnings.filter((w) => w.startsWith('gcd letters changed'))).toEqual([]);
});

test('a --by-page baseline key keeps the raw non-URL page, query included', () => {
  const withPage = (page: string) => {
    const run = makeRun(['page_view']);
    run.hits[0]!.page = page;
    return buildBaseline(run, true).keys[0]!.key.page;
  };
  expect(withPage('/products/1?gclid=TEST-x')).toBe('/products/1?gclid=TEST-x');
  expect(withPage('products/1?gclid=TEST-x')).toBe('products/1?gclid=TEST-x');
});

test('baseline save warns about a vendorHostBlocked flag, writes the file and exits 0', async () => {
  const root = await tempDir('pw-baseline-');
  const record = join(root, 'run.jsonl');
  const output = join(root, 'out', 'b.json');
  const records = makeRun(['page_view']);
  const detail = 'blocked.localhost (fixture-vendor): 1 request failed with net::ERR_CONNECTION_REFUSED. A DNS or ad-block filter on this machine may block it.';
  const flag = { type: 'flag', id: newId('flag'), runId: records.run.id, kind: 'vendorHostBlocked', recordIds: [newId('request')], detail };
  await writeFile(record, [records.run, ...records.consentEpochs, ...records.hits, flag].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const stderr: string[] = [];
  const code = await baselineCommand({ command: 'baseline', input: record, output, byPage: false }, { stdout: () => undefined, stderr: (t) => void stderr.push(t) });
  expect(code).toBe(0);
  expect((await readFile(output, 'utf8')).length).toBeGreaterThan(0);
  const text = stderr.join('');
  expect(text).toContain(`Warning: ${detail}\n`);
  expect(text).toMatch(/baseline saves those hits as missing/);
});

test('baseline save of a record without the flag prints no warning', async () => {
  const root = await tempDir('pw-baseline-');
  const record = join(root, 'run.jsonl');
  const records = makeRun(['page_view']);
  await writeFile(record, [records.run, ...records.consentEpochs, ...records.hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const stderr: string[] = [];
  await baselineCommand({ command: 'baseline', input: record, output: join(root, 'b.json'), byPage: false }, { stdout: () => undefined, stderr: (t) => void stderr.push(t) });
  expect(stderr.join('')).toBe('');
});

test('V150 warns without drift when an older baseline classed a phone as numeric', () => {
  const saved = makeRun(['page_view']);
  pushTo(saved, { event: 'purchase', phone: '+4512345678' }, 'dle_1');
  const old = buildBaseline(saved, false);
  old.dataLayer!.find((group) => group.event === 'purchase')!.paths.find((path) => path.path === 'phone')!.classes = ['numeric'];
  const baseline = parseBaseline(JSON.stringify(old), 'baseline.json');
  const now = makeRun(['page_view']);
  pushTo(now, { event: 'purchase', phone: '+4512345678' }, 'dle_2');
  const result = compareBaseline(baseline, now);
  expect(result.drift).toBe(false);
  expect(result.warnings).toContain('dataLayer class change phone: numeric -> phone in purchase [epoch undecided, frame main, kind object]');
});

test('C140 old baselines warn once and unknown classes are invalid', () => {
  const saved = makeRun(['page_view']);
  pushTo(saved, { event: 'purchase', currency: 'USD' }, 'dle_1');
  const baseline = buildBaseline(saved, false);
  const old = { ...baseline, dataLayer: baseline.dataLayer!.map((g) => ({ ...g, paths: g.paths.map((p) => ({ path: p.path, types: p.types })) })) };
  const loaded = parseBaseline(JSON.stringify(old), 'old.json');
  const now = makeRun(['page_view']);
  pushTo(now, { event: 'purchase', currency: '' }, 'dle_2');
  const warnings = compareBaseline(loaded, now).warnings;
  expect(warnings.filter((w) => w === 'dataLayer value classes not compared: the baseline was saved before 0.14.0. Save it again to compare them.')).toHaveLength(1);
  expect(warnings.some((w) => w.startsWith('dataLayer class change'))).toBe(false);
  const invalid = { ...baseline, dataLayer: baseline.dataLayer!.map((g) => ({ ...g, paths: g.paths.map((p) => ({ ...p, classes: ['secret'] })) })) };
  expect(JSON.stringify(invalid)).toContain('secret');
  expect(() => parseBaseline(JSON.stringify(invalid), 'bad.json')).toThrow('invalid dataLayer section');
});

test('C140 warns only when a baseline string path has no class', () => {
  const run = makeRun(['page_view']);
  const baseline = buildBaseline(run, false);
  const group = { epoch: 'undecided', event: 'purchase', kind: 'object' as const, frame: 'main' as const };
  const numbers = { ...baseline, dataLayer: [{ ...group, paths: [{ path: 'value', types: ['number'] }] }] };
  expect(compareBaseline(parseBaseline(JSON.stringify(numbers), 'numbers.json'), run).warnings.some((w) => w.startsWith('dataLayer value classes not compared'))).toBe(false);
  const mixed = { ...baseline, dataLayer: [{ ...group, paths: [{ path: 'currency', types: ['string'], classes: ['currency code'] }, { path: 'item', types: ['string'] }] }] };
  expect(compareBaseline(parseBaseline(JSON.stringify(mixed), 'mixed.json'), run).warnings.filter((w) => w.startsWith('dataLayer value classes not compared'))).toHaveLength(1);
});

function merged(first: RunRecords, more: RunRecords[], warnings: string[] = [], byPage = false) {
  const merge = new ShapeMerge(hitShape(first, { byPage }));
  for (const r of more) merge.add(hitShape(r, { byPage }), warnings);
  return buildBaseline(first, byPage, merge);
}

async function saveRecords(dir: string, runs: RunRecords[]): Promise<string[]> {
  const paths: string[] = [];
  for (const [i, r] of runs.entries()) {
    const path = join(dir, `run${i}.jsonl`);
    await writeFile(path, [r.run, ...r.consentEpochs, ...r.hits].map((x) => JSON.stringify(x)).join('\n') + '\n');
    paths.push(path);
  }
  return paths;
}

// B150-1: #1854 fixture case, an undecided page_view that one record lacks.
test('a key missing from one record is saved optional, and a run without it passes with a note', () => {
  const baseline = merged(makeRun(['page_view', 'purchase']), [makeRun(['purchase'])]);
  expect(baseline.keys.map((k) => [k.key.event, k.optional])).toEqual([['page_view', true], ['purchase', undefined]]);
  const result = compareBaseline(baseline, makeRun(['purchase']));
  expect(result).toMatchObject({ drift: false, added: 0, removed: 0 });
  expect(result.warnings).toContain('optional key not seen: ga4 page_view [epoch undecided]. This is not drift.');
  expect(result.optionalMissing).toEqual([{ vendor: 'ga4', event: 'page_view', epoch: 'undecided' }]);
});

test('a key missing from the first record only is optional too, with the tuples of the record that has it', () => {
  const baseline = merged(makeRun(['purchase']), [makeRun(['purchase', 'page_view'])]);
  expect(baseline.keys.find((k) => k.key.event === 'page_view')).toMatchObject({ optional: true, tuples: [{ count: 1 }] });
  expect(baseline.keys.find((k) => k.key.event === 'purchase')).not.toHaveProperty('optional');
});

// B150-2
test('a present optional key still drifts on another tuple, and a missing required key drifts', () => {
  const baseline = merged(makeRun(['page_view', 'purchase']), [makeRun(['purchase'])]);
  const other = makeRun(['page_view', 'purchase']);
  other.hits[0]!.consent = { ...other.hits[0]!.consent, raw: { gcs: 'G111' } };
  const tuple = compareBaseline(baseline, other);
  expect(tuple.drift).toBe(true);
  expect(tuple.changes.some((c) => c.includes('ga4 page_view'))).toBe(true);
  const gone = compareBaseline(baseline, makeRun(['page_view']));
  expect(gone.drift).toBe(true);
  expect(gone.changes.some((c) => c.startsWith('removed ga4 purchase'))).toBe(true);
});

test('an optional key found only in another epoch is a new key and drift', () => {
  const baseline = merged(makeRun(['page_view', 'purchase']), [makeRun(['purchase'])]);
  const later = makeRun(['purchase', 'page_view']);
  later.consentEpochs = [...later.consentEpochs, { ...later.consentEpochs[0]!, id: newId('consentEpoch'), startT: 100, label: 'accept' }] as RunRecords['consentEpochs'];
  later.hits[1]!.t = 150;
  const result = compareBaseline(baseline, later);
  expect(result.drift).toBe(true);
  expect(result.changes.some((c) => c.startsWith('added ga4 page_view') && c.includes('epoch accept'))).toBe(true);
});

test('an optional key that lost one of two hits to the next epoch is drift, not a move', () => {
  const baseline = merged(runWithEpochs([{ t: 10 }, { t: 10 }], ['undecided', 'granted']), [runWithEpochs([], ['undecided', 'granted'])]);
  expect(baseline.keys[0]).toMatchObject({ optional: true });
  const result = compareBaseline(baseline, runWithEpochs([{ t: 10 }, { t: 150 }], ['undecided', 'granted']));
  expect(result.drift).toBe(true);
  expect(result.warnings.filter((w) => w.startsWith('moved '))).toEqual([]);
});

test('a required key that lost its hit to an optional key of the next epoch is drift, not a move', () => {
  const baseline = merged(runWithEpochs([{ t: 10 }, { t: 150 }], ['undecided', 'granted']), [runWithEpochs([{ t: 10 }], ['undecided', 'granted'])]);
  expect(baseline.keys.map((k) => [k.key.epoch, k.optional])).toEqual([['granted', true], ['undecided', undefined]]);
  const result = compareBaseline(baseline, runWithEpochs([{ t: 150 }, { t: 150 }], ['undecided', 'granted']));
  expect(result.drift).toBe(true);
  expect(result.changes.some((c) => c.startsWith('removed meta PageView') && c.includes('epoch undecided'))).toBe(true);
});

test('a strict baseline still treats a hit moved across one consent answer as a move', () => {
  const baseline = buildBaseline(runWithEpochs([{ t: 10 }], ['undecided', 'granted']), false);
  const result = compareBaseline(baseline, runWithEpochs([{ t: 150 }], ['undecided', 'granted']));
  expect(result.drift).toBe(false);
  expect(result.warnings.some((w) => w.startsWith('moved meta PageView'))).toBe(true);
});

// B150-3
test('the drift lines of an optional group hold no query value of a relative page', () => {
  const secret = 'ZXhhbXBsZS1jbGljay1pZC0xMjM0NTY3ODkw';
  const at = (events: string[]) => {
    const r = makeRun(events);
    for (const h of r.hits) h.page = `/p?gclid=${secret}`;
    return r;
  };
  const baseline = merged(at(['page_view', 'purchase']), [at(['purchase'])], [], true);
  const changed = at(['page_view', 'purchase']);
  changed.hits[0]!.consent = { ...changed.hits[0]!.consent, raw: { gcs: 'G111' } };
  const tuple = compareBaseline(baseline, changed);
  const counted = compareBaseline(baseline, at(['page_view', 'page_view', 'purchase']));
  expect(tuple.drift).toBe(true);
  expect(tuple.changes.some((c) => c.startsWith('added tuple ga4 page_view'))).toBe(true);
  expect(counted.changes.some((c) => c.startsWith('count ga4 page_view'))).toBe(true);
  for (const line of [...tuple.changes, ...counted.changes]) expect(line).not.toContain(secret);
  const strict = compareBaseline(buildBaseline(at(['purchase']), true), at(['purchase', 'add_to_cart']));
  expect(strict.changes.join('\n')).toContain(secret);
});

test('a hand-marked optional key is read, and the note names vendor, event, epoch and page', () => {
  const full = buildBaseline(makeRun(['page_view', 'purchase']), true);
  const marked = parseBaseline(JSON.stringify({ ...full, keys: full.keys.map((k) => (k.key.event === 'page_view' ? { ...k, optional: true } : k)) }), 'b.json');
  const result = compareBaseline(marked, makeRun(['purchase']));
  expect(result.drift).toBe(false);
  expect(result.optionalMissing).toEqual([{ vendor: 'ga4', event: 'page_view', epoch: 'undecided', page: '/p' }]);
  expect(result.warnings.join('\n')).toContain('page /p');
  expect(() => parseBaseline(JSON.stringify({ ...full, keys: [{ ...full.keys[0], optional: 'yes' }] }), 'b.json')).toThrow('not a valid baseline file');
  expect(compareBaseline(buildBaseline(makeRun(['purchase']), false), makeRun(['purchase']))).not.toHaveProperty('optionalMissing');
});

test('the optional notes and the save warning hold no query value of a relative page', () => {
  const secret = 'ZXhhbXBsZS1jbGljay1pZC0xMjM0NTY3ODkw';
  const withQuery = (events: string[], gcs = 'G100') => {
    const r = makeRun(events);
    for (const h of r.hits) {
      h.page = `/p?gclid=${secret}#frag`;
      h.consent = { ...h.consent, raw: { gcs } };
    }
    return r;
  };
  const warnings: string[] = [];
  const baseline = merged(withQuery(['page_view', 'purchase']), [withQuery(['purchase'], 'G111')], warnings, true);
  const result = compareBaseline(baseline, withQuery(['purchase', 'x']));
  expect(JSON.stringify(baseline.keys)).toContain(secret);
  for (const text of [...warnings, ...result.warnings, JSON.stringify(result.optionalMissing)]) expect(text).not.toContain(secret);
  expect(warnings.join('\n')).toContain('ga4 purchase [epoch undecided, page /p]');
  expect(result.optionalMissing).toEqual([{ vendor: 'ga4', event: 'page_view', epoch: 'undecided', page: '/p' }]);
});

// B150-4
test('records of another scenario, store, variant, consent cell or unnamed site exit 2 and write nothing', async () => {
  const dir = await tempDir('pw-baseline-');
  const mismatches: Array<Partial<RunRecords['run']>> = [{ scenario: 'other.yml' }, { store: 'shop' }, { variant: 'workspace' }, { consentCell: 'accept' }, { site: 'http://other.test:3000' }];
  for (const [i, change] of mismatches.entries()) {
    const second = makeRun(['page_view']);
    Object.assign(second.run, change);
    const [p0, p1] = await saveRecords(dir, [makeRun(['page_view']), second]);
    const [written0, written1] = [await readRun(p0!), await readRun(p1!)];
    const field = Object.keys(change)[0] as keyof RunRecords['run'];
    expect(written1.run[field]).toBe(change[field]);
    expect(written0.run[field]).not.toBe(change[field]);
    const out = join(dir, `out${i}.json`);
    const err: string[] = [];
    expect(await main(['baseline', 'save', p0!, out, '--with', p1!], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
    expect(err.join('')).toContain(`${p1} is not from the same scenario, store, variant and consent cell`);
    expect(await readdir(dir)).not.toContain(`out${i}.json`);
  }
});

test('two records of one named store may differ in site, and two of one site are one cell', async () => {
  const dir = await tempDir('pw-baseline-');
  const a = makeRun(['page_view']);
  const b = makeRun(['page_view']);
  Object.assign(a.run, { store: 'shop' });
  Object.assign(b.run, { store: 'shop', site: 'http://other.test:3000' });
  const [p0, p1] = await saveRecords(dir, [a, b]);
  expect(await main(['baseline', 'save', p0!, join(dir, 'b.json'), '--with', p1!], { stdout: () => {}, stderr: () => {} })).toBe(0);
});

test('differing tuples for one key print a save warning that names the key', async () => {
  const dir = await tempDir('pw-baseline-');
  const second = makeRun(['page_view']);
  second.hits[0]!.consent = { ...second.hits[0]!.consent, raw: { gcs: 'G111' } };
  const [p0, p1] = await saveRecords(dir, [makeRun(['page_view']), second]);
  const err: string[] = [];
  expect(await main(['baseline', 'save', p0!, join(dir, 'b.json'), '--with', p1!], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(0);
  expect(err.join('')).toContain('differ in the consent tuples of ga4 page_view [epoch undecided]');
  expect(err.join('')).toContain('waiting for the matching browser hit before that step keeps the tuple stable');
  const saved = JSON.parse(await readFile(join(dir, 'b.json'), 'utf8')) as { keys: { tuples: { consent: { gcs: string } }[] }[] };
  expect(saved.keys[0]!.tuples[0]!.consent.gcs).toBe('G100');
});

test('--with is only for baseline save, and repeats', () => {
  expect(() => parseCli(['run', 's.yml', '--with', 'x.jsonl'])).toThrow('--with is only for baseline save');
  expect(parseCli(['baseline', 'save', 'a.jsonl', '--with', 'b.jsonl', '--with', 'c.jsonl'])).toMatchObject({ command: 'baseline', with: ['b.jsonl', 'c.jsonl'] });
  expect(parseCli(['baseline', 'save', 'a.jsonl'])).not.toHaveProperty('with');
});

// B150-5: the text is what main (d54e46b) writes for this record.
const MAIN_SAVED = `{
  "baselineSchemaVersion": 1,
  "scenario": "s.yml",
  "site": "localhost",
  "byPage": false,
  "keys": [
    {
      "key": {
        "epoch": "undecided",
        "vendor": "ga4",
        "event": "page_view"
      },
      "tuples": [
        {
          "consent": {
            "analytics": "denied",
            "ads": "denied",
            "adUserData": "denied",
            "adPersonalization": "denied",
            "gcs": "G100",
            "gcd": ""
          },
          "ids": [
            "client_id"
          ],
          "count": 1
        }
      ]
    }
  ],
  "dataLayer": []
}
`;

test('a one-record save writes the file main writes', async () => {
  const dir = await tempDir('pw-baseline-');
  const [p0] = await saveRecords(dir, [makeRun(['page_view'])]);
  expect(await main(['baseline', 'save', p0!, join(dir, 'b.json')], { stdout: () => {}, stderr: () => {} })).toBe(0);
  expect(await readFile(join(dir, 'b.json'), 'utf8')).toBe(MAIN_SAVED);
});
