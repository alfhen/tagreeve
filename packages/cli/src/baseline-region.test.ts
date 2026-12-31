import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId, type RunRecords } from '@tagreeve/core';
import { expect, test } from 'vitest';
import { parseCli, UsageError } from './args.ts';
import { buildBaseline, checkBaselineRegion, defaultBaselineName, parseBaseline } from './baseline.ts';
import { main } from './main.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();

const EU = { name: 'eu', locale: 'de-DE', timezone: 'Europe/Berlin' };

function record(region?: typeof EU, scenario = 'checkout.yml'): RunRecords {
  const runId = newId('run');
  return {
    run: { type: 'run', id: runId, recordSchemaVersion: 5, scenario, site: 'http://localhost:3000', startedAt: 0, pingwrightVersion: '0.16.0', browser: { name: 'chromium', version: '1' }, networkMode: 'stub', gtmOverride: null, containerVersions: {}, identity: null, ...(region && { region }) },
    steps: [], requests: [], responses: [], hits: [], dataLayerEvents: [], tagReports: [], consentEpochs: [], checkpoints: [], results: [], flags: [], collectorReports: [], invalidReports: [],
  } as unknown as RunRecords;
}

const lines = (r: RunRecords) => `${JSON.stringify(r.run)}\n`;

// G160-2
test('a baseline from a regional record holds the region name, and one from a plain record holds none', () => {
  expect(buildBaseline(record(EU), false).region).toBe('eu');
  expect(buildBaseline(record(), false)).not.toHaveProperty('region');
});

// G160-2
test('a regional record is saved under region/<name>/ and a plain one beside it', () => {
  expect(defaultBaselineName(record(EU).run)).toBe('region/eu/checkout.json');
  expect(defaultBaselineName({ ...record(EU).run, store: 'se', consentCell: 'accept' })).toBe('region/eu/consent/accept/checkout.se.json');
  expect(defaultBaselineName(record().run)).toBe('checkout.json');
});

test('a record whose region name could leave the folder cannot name a baseline file', () => {
  expect(() => defaultBaselineName(record({ ...EU, name: '../x' }).run)).toThrow('Give the baseline path');
});

test('a baseline file with a bad region name is invalid, without quoting it', () => {
  const file = (region: unknown) => JSON.stringify({ ...buildBaseline(record(), false), region });
  expect(parseBaseline(file('eu'), 'b.json').region).toBe('eu');
  for (const bad of ['EU', '../x', 5, '']) expect(() => parseBaseline(file(bad), 'b.json'), String(bad)).toThrow('b.json is not a valid baseline file');
});

// G160-2: a record whose region name the baseline reader would refuse is not saved, also to an explicit path.
test('baseline save refuses a record whose region name is not a region name, and writes no file', async () => {
  const dir = await tempDir('pw-baseline-region-name-');
  const path = join(dir, 'upper.jsonl');
  await writeFile(path, lines(record({ ...EU, name: 'EU' })));
  const out = join(dir, 'b.json');
  const err: string[] = [];
  expect(await main(['baseline', 'save', path, out], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
  expect(err.join('')).toContain('is from a region whose name is not a region name');
  expect(await readdir(dir)).not.toContain('b.json');
});

// G160-3
test('checkBaselineRegion is silent for the same region and names both regions otherwise', () => {
  const eu = buildBaseline(record(EU), false);
  const plain = buildBaseline(record(), false);
  expect(checkBaselineRegion(eu, 'eu', 'b.json')).toBeUndefined();
  expect(checkBaselineRegion(plain, undefined, 'b.json')).toBeUndefined();
  expect(checkBaselineRegion(eu, 'us', 'b.json')).toContain('b.json is a baseline for region eu, and this run is for region us');
  expect(checkBaselineRegion(eu, undefined, 'b.json')).toContain('for region eu, and this run is for no region');
  expect(checkBaselineRegion(plain, 'eu', 'b.json')).toContain('for no region, and this run is for region eu');
});

// G160-2 and G160-3
test('baseline save writes region/eu/ and refuses --with a record of another region or none', async () => {
  const dir = await tempDir('pw-baseline-region-');
  const euPath = join(dir, 'eu.jsonl');
  const usPath = join(dir, 'us.jsonl');
  const plainPath = join(dir, 'plain.jsonl');
  await writeFile(euPath, lines(record(EU)));
  await writeFile(usPath, lines(record({ name: 'us', locale: 'en-US', timezone: 'America/New_York' })));
  await writeFile(plainPath, lines(record()));
  const before = process.cwd();
  process.chdir(dir);
  try {
    for (const other of [usPath, plainPath]) {
      const err: string[] = [];
      expect(await main(['baseline', 'save', euPath, '--with', other], { stdout: () => {}, stderr: (t) => err.push(t) })).toBe(2);
      expect(err.join('')).toContain('Save one baseline from records of one region');
    }
    expect(await readdir(dir)).not.toContain('tagreeve');

    expect(await main(['baseline', 'save', euPath], { stdout: () => {}, stderr: () => {} })).toBe(0);
    expect(JSON.parse(await readFile(join(dir, 'tagreeve/baselines/region/eu/checkout.json'), 'utf8')).region).toBe('eu');
    expect(await main(['baseline', 'save', plainPath], { stdout: () => {}, stderr: () => {} })).toBe(0);
    expect(await readdir(join(dir, 'tagreeve/baselines'))).toEqual(['checkout.json', 'region']);
  } finally {
    process.chdir(before);
  }
});

// G160-4
test('--region is only a run option and takes a lowercase name', () => {
  expect(parseCli(['run', 's.yml', '--site', 'http://localhost:1', '--region', 'eu'])).toMatchObject({ region: 'eu' });
  expect(parseCli(['run', 's.yml', '--site', 'http://localhost:1'])).not.toHaveProperty('region');
  expect(() => parseCli(['suite', 'd', '--site', 'http://localhost:1', '--region', 'eu'])).toThrow('--region is only for run.');
  expect(() => parseCli(['suite', 'd', '--site', 'http://localhost:1', '--regions', 'eu,us'])).toThrow(UsageError);
  for (const argv of [['diff', 'a.jsonl', 'b.jsonl'], ['baseline', 'save', 'r.jsonl'], ['report', 'r.jsonl', '--html', 'o.html'], ['install-browser'], ['server-container', 'build']]) {
    expect(() => parseCli([...argv, '--region', 'eu']), argv[0]).toThrow('--region is only for run.');
  }
  const message = (() => {
    try {
      parseCli(['run', 's.yml', '--site', 'http://localhost:1', '--region', 'Secret-Typed']);
    } catch (error) {
      return (error as Error).message;
    }
    return '';
  })();
  expect(message).toContain('--region must be a region name: lowercase');
  expect(message).not.toContain('Secret');
});
