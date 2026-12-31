import { newId, RunWriter, type ConsentState, type DataLayerEvent, type Hit, type Result, type RunRecords, type TagreeveRecord } from '@tagreeve/core';
import { mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { main } from './main.ts';
import type { SuiteCell, SuiteManifest } from './suite.ts';
import { cellId, diffSuites, formatSuiteDiff, loadSuiteForDiff, type LoadedSuite, type SuiteDiffOptions } from './suite-diff.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();
const DENIED: ConsentState = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied' };
const options: SuiteDiffOptions = { byPage: false, acrossFrames: false, allFlags: false };

function records(scenario: string, variant: string, events: string[], results: [string, boolean, 'warn'?][] = []): RunRecords {
  const runId = newId('run');
  const hits: Hit[] = events.map((event, i) => ({
    type: 'hit',
    id: newId('hit'),
    runId,
    stepId: null,
    requestId: newId('request'),
    t: 1500 + i,
    vendor: 'ga4',
    event,
    consent: { ...DENIED, raw: {} },
    ids: { hashes: {} },
    page: 'https://shop.example.com/',
    transport: 'image',
    params: {},
    fields: [],
    fieldsComplete: true,
    idFields: [],
  }));
  const rs: Result[] = results.map(([expectation, pass, severity]) => ({ type: 'result', id: newId('result'), runId, expectation, pass, evidence: [], ...(severity && { severity }) }));
  return {
    run: {
      type: 'run',
      id: runId,
      recordSchemaVersion: 5,
      scenario,
      variant,
      site: 'https://shop.example.com',
      startedAt: 1_800_000_000_000,
      pingwrightVersion: '0.16.0',
      browser: { name: 'chromium', version: '156' },
      networkMode: 'stub',
      gtmOverride: null,
      containerVersions: {},
      identity: null,
    },
    steps: [],
    requests: [],
    responses: [],
    hits,
    dataLayerEvents: [],
    tagReports: [],
    consentEpochs: [{ type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 0, endT: null, source: 'test', label: 'denied', state: DENIED }],
    checkpoints: [],
    results: rs,
    flags: [],
    collectorReports: [],
    invalidReports: [],
  };
}

const cell = (scenario: string, labels: Record<string, string>, status: SuiteCell['status'], record?: string): SuiteCell => ({
  scenario,
  variant: 'published',
  labels,
  status,
  exitCode: status === 'pass' ? 0 : status === 'error' ? 2 : 1,
  ...(record && { record }),
});

function suite(dir: string, cells: [SuiteCell, RunRecords | undefined][]): LoadedSuite {
  const manifest = { suiteSchemaVersion: 3, id: 's', startedAt: 1_800_000_000_000, site: 'https://shop.example.com', stores: [], variants: ['published'], cells: cells.map(([c]) => c), diffs: [], exitCode: 0 } as SuiteManifest;
  return { dir, manifest, records: new Map(cells.map(([c, r]) => [c, r])) };
}

test('cells pair by store and consent labels, whatever order the manifests list them', () => {
  const eu = cell('checkout', { store: 'eu', consent: 'accept' }, 'pass', 'eu-a.jsonl');
  const us = cell('checkout', { store: 'us', consent: 'accept' }, 'pass', 'us-a.jsonl');
  const euReject = cell('checkout', { store: 'eu', consent: 'reject' }, 'pass', 'eu-r.jsonl');
  const a = suite('a', [
    [eu, records('checkout', 'published', ['page_view', 'purchase'])],
    [us, records('checkout', 'published', ['page_view'])],
    [euReject, records('checkout', 'published', ['page_view'])],
  ]);
  const b = suite('b', [
    [{ ...euReject, record: 'x.jsonl' }, records('checkout', 'published', ['page_view'])],
    [{ ...us, record: 'y.jsonl' }, records('checkout', 'published', ['page_view'])],
    [{ ...eu, record: 'z.jsonl' }, records('checkout', 'published', ['page_view'])],
  ]);
  a.records.get(us)!.hits.push(...records('checkout', 'published', ['add_to_cart']).hits);
  const result = diffSuites(a, b, options);
  expect(result.cells.map((c) => c.labels)).toEqual([
    { consent: 'accept', store: 'eu' },
    { consent: 'accept', store: 'us' },
    { consent: 'reject', store: 'eu' },
  ]);
  const removed = result.cells.map((c) => c.diff!.removed.length);
  expect(removed).toEqual([1, 1, 0]);
  expect(result.cells.map((c) => c.diff!.removed.map((h) => h.key.event))).toEqual([['purchase'], ['add_to_cart'], []]);
  expect(cellId(eu)).not.toBe(cellId(us));
  expect(cellId(eu)).toBe(cellId({ ...eu, labels: { consent: 'accept', store: 'eu' } }));
});

test('a cell on one side only is listed, with its labels', () => {
  const a = suite('a', [[cell('old', { store: 'eu' }, 'pass', 'o.jsonl'), records('old', 'published', [])]]);
  const b = suite('b', [[cell('new', {}, 'pass', 'n.jsonl'), records('new', 'published', [])]]);
  const result = diffSuites(a, b, options);
  expect(result.cells).toEqual([]);
  expect(result.onlyA).toEqual([{ scenario: 'old', variant: 'published', labels: { store: 'eu' } }]);
  expect(result.onlyB).toEqual([{ scenario: 'new', variant: 'published', labels: {} }]);
});

test('the results list holds each expectation whose outcome changed, by name, sorted', () => {
  const a = suite('a', [
    [cell('c', {}, 'pass', 'a.jsonl'), records('c', 'published', ['page_view'], [['must: ga4 page_view', true], ['builtin: doubleSend', true], ['builtin: deniedIdentifiers', true], ['must: gone', true]])],
  ]);
  const b = suite('b', [
    [cell('c', {}, 'fail', 'b.jsonl'), records('c', 'published', ['page_view'], [['must: ga4 page_view', true], ['builtin: doubleSend', false, 'warn'], ['builtin: deniedIdentifiers', false], ['mustNot: new', true]])],
  ]);
  const [c] = diffSuites(a, b, options).cells;
  expect(c!.results).toEqual([
    { expectation: 'builtin: deniedIdentifiers', a: 'pass', b: 'fail' },
    { expectation: 'builtin: doubleSend', a: 'pass', b: 'warn' },
    { expectation: 'must: gone', a: 'pass', b: 'absent' },
    { expectation: 'mustNot: new', a: 'absent', b: 'pass' },
  ]);
  expect(c!.status).toEqual({ a: 'pass', b: 'fail' });
});

test('a cell with no record on a side lists its status only, and an unchanged cell is not printed', () => {
  const a = suite('a', [
    [cell('gone', {}, 'pass', 'g.jsonl'), records('gone', 'published', ['page_view'], [['must: x', true]])],
    [cell('same', {}, 'pass', 's.jsonl'), records('same', 'published', ['page_view'])],
  ]);
  const b = suite('b', [
    [cell('gone', {}, 'error'), undefined],
    [cell('same', {}, 'pass', 's2.jsonl'), records('same', 'published', ['page_view'])],
  ]);
  const result = diffSuites(a, b, options);
  expect(result.cells[0]).toEqual({ scenario: 'gone', variant: 'published', labels: {}, status: { a: 'pass', b: 'error' }, results: [], diff: null });
  const text = formatSuiteDiff(result, false);
  expect(text).toContain('gone (published)');
  expect(text).toContain('status: pass -> error');
  expect(text).not.toContain('same (');
  expect(text.trimEnd().split('\n').at(-1)).toBe('1 cell changed, 1 not changed, 0 on one side only');
});

async function writeSuite(dir: string, cells: [SuiteCell, RunRecords][]): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const [c, rec] of cells) {
    const writer = await RunWriter.create(dir, rec.run);
    const { run, truncatedAtLine, ...rest } = rec;
    void run;
    void truncatedAtLine;
    for (const record of Object.values(rest).flat() as TagreeveRecord[]) await writer.append(record);
    await writer.close();
    await rename(writer.path, join(dir, c.record!));
  }
  const manifest = { suiteSchemaVersion: 3, id: 's', startedAt: 1_800_000_000_000, site: 'https://shop.example.com', stores: [], variants: ['published'], cells: cells.map(([c]) => c), diffs: [], exitCode: 0 };
  await writeFile(join(dir, 'suite.json'), JSON.stringify(manifest));
}

test('a record name that leaves its suite folder is refused, though the file it names is readable', async () => {
  const root = await tempDir('pw-suite-diff-');
  const good = cell('c', {}, 'pass', 'c.jsonl');
  await writeSuite(join(root, 'a'), [[good, records('c', 'published', ['page_view'])]]);
  await writeSuite(join(root, 'outside'), [[good, records('c', 'published', ['page_view'])]]);
  const escaping = join(root, 'b');
  await writeSuite(escaping, [[good, records('c', 'published', ['page_view'])]]);
  const manifestPath = join(escaping, 'suite.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { cells: SuiteCell[] };
  manifest.cells[0]!.record = '../outside/c.jsonl';
  await writeFile(manifestPath, JSON.stringify(manifest));

  const target = await readFile(join(escaping, manifest.cells[0]!.record!));
  expect(target.length).toBeGreaterThan(0);

  const err: string[] = [];
  const io = { stdout: () => {}, stderr: (t: string) => void err.push(t) };
  await expect(loadSuiteForDiff(escaping, io)).rejects.toThrow('outside its folder');
  expect(await main(['diff', join(root, 'a'), escaping], io)).toBe(2);
  expect(err.join('')).toContain('outside its folder');
});

test('a record that is named but cannot be read exits 2, and a folder with a file is a usage error', async () => {
  const root = await tempDir('pw-suite-diff-');
  const c = cell('c', {}, 'pass', 'c.jsonl');
  await writeSuite(join(root, 'a'), [[c, records('c', 'published', ['page_view'])]]);
  await writeSuite(join(root, 'b'), [[c, records('c', 'published', ['page_view'])]]);
  await writeFile(join(root, 'b', 'c.jsonl'), '{"type":"request"}\n');
  const err: string[] = [];
  const io = { stdout: () => {}, stderr: (t: string) => void err.push(t) };
  expect(await main(['diff', join(root, 'a'), join(root, 'b')], io)).toBe(2);
  expect(err.join('')).toContain('c.jsonl');
  err.length = 0;
  expect(await main(['diff', join(root, 'a'), join(root, 'a', 'c.jsonl')], io)).toBe(2);
  expect(err.join('')).toContain('not one of each');
  expect(err.join('')).toContain('tagreeve diff --help');
});

test('two suites of one folder print the changed cell and exit 0', async () => {
  const root = await tempDir('pw-suite-diff-');
  await writeSuite(join(root, 'a'), [[cell('c', {}, 'pass', 'c.jsonl'), records('c', 'published', ['page_view', 'add_to_cart'], [['must: ga4 add_to_cart', true]])]]);
  await writeSuite(join(root, 'b'), [[cell('c', {}, 'fail', 'c.jsonl'), records('c', 'published', ['page_view'], [['must: ga4 add_to_cart', false]])]]);
  const out: string[] = [];
  expect(await main(['diff', join(root, 'a'), join(root, 'b')], { stdout: (t) => void out.push(t), stderr: () => {} })).toBe(0);
  const text = out.join('');
  expect(text).toContain('c (published)');
  expect(text).toContain('status: pass -> fail');
  expect(text).toContain('must: ga4 add_to_cart: pass -> fail');
  expect(text).toContain('removed');
  expect(text.trimEnd().split('\n').at(-1)).toBe('1 cell changed, 0 not changed, 0 on one side only');
});

test('two cells that differ only in a label other than store and consent keep their own records', () => {
  const north = cell('c', { region: 'north' }, 'pass', 'n.jsonl');
  const south = cell('c', { region: 'south' }, 'pass', 's.jsonl');
  const a = suite('a', [[north, records('c', 'published', ['page_view', 'north_only'])], [south, records('c', 'published', ['page_view'])]]);
  const b = suite('b', [[{ ...north, record: 'n2.jsonl' }, records('c', 'published', ['page_view'])], [{ ...south, record: 's2.jsonl' }, records('c', 'published', ['page_view', 'south_new'])]]);
  const result = diffSuites(a, b, options);
  expect(result.cells.map((c) => [c.labels.region, c.diff!.removed.map((h) => h.key.event), c.diff!.added.map((h) => h.key.event)])).toEqual([
    ['north', ['north_only'], []],
    ['south', [], ['south_new']],
  ]);
});

test('an expectation name a record holds twice keeps its name and each outcome', () => {
  const a = suite('a', [[cell('c', {}, 'pass', 'a.jsonl'), records('c', 'published', [], [['must: x', true], ['must: x', true]])]]);
  const b = suite('b', [[cell('c', {}, 'fail', 'b.jsonl'), records('c', 'published', [], [['must: x', true], ['must: x', false]])]]);
  expect(diffSuites(a, b, options).cells[0]!.results).toEqual([{ expectation: 'must: x', a: 'pass', b: 'fail' }]);
});

test('a cell whose only difference is a warning is printed as a note and not counted as changed', () => {
  const a = suite('a', [[cell('c', {}, 'pass', 'a.jsonl'), records('c', 'published', ['page_view'])]]);
  const rb = records('c', 'published', ['page_view']);
  rb.run.recordSchemaVersion = 4;
  const b = suite('b', [[cell('c', {}, 'pass', 'b.jsonl'), rb]]);
  const text = formatSuiteDiff(diffSuites(a, b, options), false);
  expect(text).toContain('Notes on cells that did not change:');
  expect(text).toContain('Warning: The runs have different record schema versions (5 and 4)');
  expect(text.trimEnd().split('\n').at(-1)).toBe('0 cells changed, 1 not changed, 0 on one side only');
});

test('a cell listed twice in one manifest is an error, not a silent pick', () => {
  const c = cell('c', {}, 'pass', 'a.jsonl');
  const a = suite('a', [[c, records('c', 'published', [])], [{ ...c, record: 'a2.jsonl' }, records('c', 'published', [])]]);
  expect(() => diffSuites(a, suite('b', []), options)).toThrow('twice');
});

test('a record that is a link to a file outside the suite folder is refused', async () => {
  const root = await tempDir('pw-suite-diff-');
  const c = cell('c', {}, 'pass', 'c.jsonl');
  await writeSuite(join(root, 'outside'), [[c, records('c', 'published', ['page_view'])]]);
  await writeSuite(join(root, 'b'), [[c, records('c', 'published', ['page_view'])]]);
  await rm(join(root, 'b', 'c.jsonl'));
  await symlink(join(root, 'outside', 'c.jsonl'), join(root, 'b', 'c.jsonl'));
  expect((await readFile(join(root, 'b', 'c.jsonl'))).length).toBeGreaterThan(0);
  await expect(loadSuiteForDiff(join(root, 'b'), { stdout: () => {}, stderr: () => {} })).rejects.toThrow('outside its folder');
});

test('a mixed folder and file is a usage error before an event map is read', async () => {
  const root = await tempDir('pw-suite-diff-');
  const c = cell('c', {}, 'pass', 'c.jsonl');
  await writeSuite(join(root, 'a'), [[c, records('c', 'published', [])]]);
  const err: string[] = [];
  expect(await main(['diff', join(root, 'a'), join(root, 'a', 'c.jsonl'), '--event-map', join(root, 'missing.json')], { stdout: () => {}, stderr: (t) => void err.push(t) })).toBe(2);
  expect(err.join('')).toContain('not one of each');
});

test('a cell with only a hidden platform-flag change keeps the hint, and --all-flags counts it as changed', () => {
  const ra = records('c', 'published', ['page_view']);
  const rb = records('c', 'published', ['page_view']);
  rb.flags.push({ type: 'flag', id: newId('flag'), runId: rb.run.id, kind: 'platformHost', detail: 'telemetry.example.com: 1 request', recordIds: [], t: 1 } as never);
  const a = suite('a', [[cell('c', {}, 'pass', 'a.jsonl'), ra]]);
  const b = suite('b', [[cell('c', {}, 'pass', 'b.jsonl'), rb]]);
  const result = diffSuites(a, b, options);
  const hidden = formatSuiteDiff(result, false);
  expect(hidden).toContain('flag count change');
  expect(hidden).toContain('use --all-flags');
  expect(hidden.trimEnd().split('\n').at(-1)).toBe('0 cells changed, 1 not changed, 0 on one side only');
  expect(formatSuiteDiff(result, true).trimEnd().split('\n').at(-1)).toBe('1 cell changed, 0 not changed, 0 on one side only');
});

test('a record from another consent state than its cell is refused', async () => {
  const root = await tempDir('pw-suite-diff-');
  const c = cell('c', { consent: 'accept' }, 'pass', 'c.jsonl');
  const rec = records('c', 'published', ['page_view']);
  rec.run.consentCell = 'reject';
  await writeSuite(join(root, 'a'), [[c, rec]]);
  await expect(loadSuiteForDiff(join(root, 'a'), { stdout: () => {}, stderr: () => {} })).rejects.toThrow('is for consent state reject, but its cell is consent accept');
});

test('a push kind change alone counts as a changed cell', () => {
  const push = (args: unknown[], runId: RunRecords['run']['id']): DataLayerEvent => ({
    type: 'dataLayerEvent',
    id: newId('dataLayerEvent'),
    runId,
    stepId: null,
    t: 1600,
    event: 'x',
    gtmUniqueEventId: null,
    args,
    isConsentCommand: false,
    frame: { main: true, n: 0 },
  });
  const ra = records('c', 'published', []);
  const rb = records('c', 'published', []);
  ra.dataLayerEvents.push(push([{ event: 'x', a: 1 }], ra.run.id));
  rb.dataLayerEvents.push(push(['event', 'x', { a: 1 }], rb.run.id));
  const result = diffSuites(suite('a', [[cell('c', {}, 'pass', 'a.jsonl'), ra]]), suite('b', [[cell('c', {}, 'pass', 'b.jsonl'), rb]]), options);
  expect(result.cells[0]!.diff!.dataLayer?.kindChanged).toHaveLength(1);
  expect(formatSuiteDiff(result, false).trimEnd().split('\n').at(-1)).toBe('1 cell changed, 0 not changed, 0 on one side only');
});

test('a record that names a consent state is refused for a cell with no consent label', async () => {
  const root = await tempDir('pw-suite-diff-');
  const c = cell('c', {}, 'pass', 'c.jsonl');
  const rec = records('c', 'published', ['page_view']);
  rec.run.consentCell = 'accept';
  await writeSuite(join(root, 'a'), [[c, rec]]);
  await expect(loadSuiteForDiff(join(root, 'a'), { stdout: () => {}, stderr: () => {} })).rejects.toThrow('is for consent state accept, but its cell has no consent label');
});

test('a record name that is a directory is refused, not read through its path', async () => {
  const root = await tempDir('pw-suite-diff-');
  const c = cell('c', {}, 'pass', 'c.jsonl');
  await writeSuite(join(root, 'a'), [[c, records('c', 'published', [])]]);
  await rm(join(root, 'a', 'c.jsonl'));
  await mkdir(join(root, 'a', 'c.jsonl'));
  await expect(loadSuiteForDiff(join(root, 'a'), { stdout: () => {}, stderr: () => {} })).rejects.toThrow('not a file');
});
