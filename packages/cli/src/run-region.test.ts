import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@tagreeve/core';
import { afterEach, expect, test, vi } from 'vitest';
import type { RunArgs } from './args.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();
const seen: Record<string, unknown>[] = [];

vi.mock('@tagreeve/recorder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tagreeve/recorder')>();
  return {
    ...actual,
    recordScenario: async (options: { outDir: string } & Record<string, unknown>) => {
      seen.push(options);
      const { writeFile: write } = await import('node:fs/promises');
      const path = `${options.outDir}/run.jsonl`;
      const records = { run: { type: 'run', id: newId('run'), scenario: 's.yml', site: 'http://127.0.0.1:9', startedAt: 0, gtmOverride: null }, requests: [], steps: [], checkpoints: [], responses: [], hits: [], dataLayerEvents: [], consentEpochs: [], collectorReports: [], invalidReports: [], flags: [], results: [] };
      await write(path, `${JSON.stringify(records.run)}\n`);
      return { path, records };
    },
  };
});

const { runCommand } = await import('./run.ts');

afterEach(() => {
  seen.length = 0;
});

async function setup() {
  const dir = await tempDir('pw-run-region-');
  const scenario = join(dir, 's.yml');
  const config = join(dir, 'config.yml');
  await writeFile(scenario, 'start: /\nexpect:\n  must: []\n  mustNot: []\n');
  await writeFile(config, 'configSchemaVersion: 1\nregions:\n  eu: { locale: de-DE, timezone: Europe/Berlin }\n  us: { locale: en-US, timezone: America/New_York }\n');
  const out: string[] = [];
  const err: string[] = [];
  const io = { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) };
  const base = (extra: Partial<RunArgs>) => ({ scenario, config, site: 'http://127.0.0.1:9', out: dir, vars: {}, autoconsentRules: [], json: true, ...extra }) as unknown as RunArgs;
  const baselineFile = async (name: string, region?: string) => {
    const file = join(dir, name);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, JSON.stringify({ baselineSchemaVersion: 1, scenario: 's.yml', site: '127.0.0.1', ...(region && { region }), byPage: false, keys: [] }));
    return file;
  };
  return { dir, io, out, err, base, baselineFile };
}

// G160-1
test('--region reaches the recorder as a name, locale and time zone, and the record name is the recorder\'s own', async () => {
  const t = await setup();
  await runCommand(t.base({ region: 'eu' }), t.io);
  expect(seen[0]!.region).toEqual({ name: 'eu', locale: 'de-DE', timezone: 'Europe/Berlin' });
  expect(JSON.parse(t.out.join('')).path).toMatch(/run\.jsonl$/);
});

// G160-5
test('a run without a region gives the recorder no region', async () => {
  const t = await setup();
  await runCommand(t.base({}), t.io);
  expect(seen[0]).not.toHaveProperty('region');
});

// G160-4
test('an unknown region exits 2 before the browser starts and names the presets that exist', async () => {
  const t = await setup();
  expect(await runCommand(t.base({ region: 'apac' }), t.io)).toBe(2);
  expect(seen).toEqual([]);
  expect(t.err.join('')).toContain('--region is not defined. The project config defines eu, us.');
});

// G160-2
test('a bare --baseline reads the region\'s own file, and without a region the plain file', async () => {
  const t = await setup();
  const before = process.cwd();
  process.chdir(t.dir);
  try {
    expect(await runCommand(t.base({ region: 'eu', baselineDefault: true }), t.io)).toBe(2);
    expect(t.err.join('')).toContain('tagreeve/baselines/region/eu/s.json');
    t.err.length = 0;
    expect(await runCommand(t.base({ baselineDefault: true }), t.io)).toBe(2);
    expect(t.err.join('')).toContain('tagreeve/baselines/s.json');
    expect(t.err.join('')).not.toContain('region/');
    expect(seen).toEqual([]);
  } finally {
    process.chdir(before);
  }
});

// G160-3
test('a baseline of another region, or of none, exits 2 before the browser and names both regions', async () => {
  const t = await setup();
  const eu = await t.baselineFile('eu.json', 'eu');
  const plain = await t.baselineFile('plain.json');
  const cases: [string, Partial<RunArgs>, string[]][] = [
    ['eu file, us run', { region: 'us', baseline: eu }, ['region eu', 'region us']],
    ['eu file, no region', { baseline: eu }, ['region eu', 'no region']],
    ['plain file, eu run', { region: 'eu', baseline: plain }, ['no region', 'region eu']],
  ];
  for (const [name, extra, names] of cases) {
    t.err.length = 0;
    expect(await runCommand(t.base(extra), t.io), name).toBe(2);
    for (const part of names) expect(t.err.join(''), name).toContain(part);
  }
  expect(seen).toEqual([]);
});

test('a baseline of the run\'s own region is read and the browser starts', async () => {
  const t = await setup();
  const eu = await t.baselineFile('eu.json', 'eu');
  await runCommand(t.base({ region: 'eu', baseline: eu }), t.io);
  expect(seen).toHaveLength(1);
});
