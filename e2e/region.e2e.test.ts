import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { expect, test, beforeAll } from 'vitest';
import { ga4, outDir, root, run, runCli, scenario, site } from './cli-helpers.ts';

const PRESETS = 'configSchemaVersion: 1\nregions:\n  eu: { locale: de-DE, timezone: Europe/Berlin }\n  us: { locale: en-US, timezone: America/New_York }\n';
let cwd: string;
let config: string;

beforeAll(async () => {
  cwd = await mkdtemp(join(outDir, 'region-'));
  config = join(cwd, 'config.yml');
  await writeFile(config, PRESETS);
});

const seen = (r: Awaited<ReturnType<typeof run>>) => r.records!.dataLayerEvents.find((e) => e.event === 'region_seen')!.args[0] as { language: string; timezone: string; acceptLanguage: string };
const recordOf = (r: Awaited<ReturnType<typeof run>>) => resolve(root, (JSON.parse(r.stdout) as { path: string }).path);
const withRegion = (name: string, extra: string[] = []) => run('region', ['--config', config, '--region', name, ...extra]);

// G160-1
test('--region eu gives a page in de-DE and Europe/Berlin and an Accept-Language that starts with de-DE', async () => {
  const eu = await withRegion('eu');
  expect(eu.code, eu.stderr).toBe(0);
  expect(seen(eu)).toMatchObject({ language: 'de-DE', timezone: 'Europe/Berlin' });
  expect(seen(eu).acceptLanguage.startsWith('de-DE')).toBe(true);
  expect(eu.records!.run.region).toEqual({ name: 'eu', locale: 'de-DE', timezone: 'Europe/Berlin' });
  expect(basename(recordOf(eu))).toBe(`${eu.records!.run.id}.jsonl`);
  expect(ga4(eu.records!.hits, 'lang_de_de')).toHaveLength(1);

  const us = await withRegion('us');
  expect(us.code, us.stderr).toBe(0);
  expect(seen(us)).toMatchObject({ language: 'en-US', timezone: 'America/New_York' });
}, 120_000);

// G160-5
test('a run without --region records none', async () => {
  const plain = await run('region');
  expect(plain.code, plain.stderr).toBe(0);
  expect(plain.records!.run.region).toBeUndefined();
}, 120_000);

// G160-2
test('baseline save from an eu record writes region/eu/<scenario>.json, and a bare --baseline reads it only with --region eu', async () => {
  const eu = await withRegion('eu');
  const save = await runCli(['baseline', 'save', recordOf(eu)], {}, cwd);
  expect(save.code, save.stderr).toBe(0);
  const file = join(cwd, 'tagreeve/baselines/region/eu/region.json');
  expect(JSON.parse(await readFile(file, 'utf8')).region).toBe('eu');

  const againstEu = await runCli(['run', scenario('region'), '--site', site.url, '--out', join(cwd, 'again'), '--config', config, '--region', 'eu', '--baseline', '--json'], {}, cwd);
  expect(againstEu.code, againstEu.stderr).toBe(0);
  const euSummary = JSON.parse(againstEu.stdout);
  expect(euSummary.defaults).toContainEqual({ setting: 'baseline', path: 'tagreeve/baselines/region/eu/region.json' });
  expect(euSummary.baseline).toMatchObject({ drift: false, added: 0, removed: 0 });
  expect(JSON.parse(await readFile(file, 'utf8')).keys.length, 'the eu file holds the hits it is compared with').toBeGreaterThan(0);

  const plain = await run('region');
  await runCli(['baseline', 'save', recordOf(plain)], {}, cwd);
  const noRegion = await runCli(['run', scenario('region'), '--site', site.url, '--out', join(cwd, 'again-plain'), '--baseline', '--json'], {}, cwd);
  expect(noRegion.code, noRegion.stderr).toBe(0);
  const plainSummary = JSON.parse(noRegion.stdout);
  expect(plainSummary.defaults).toContainEqual({ setting: 'baseline', path: 'tagreeve/baselines/region.json' });
  expect(plainSummary.baseline).toMatchObject({ drift: false, added: 0, removed: 0 });
  expect(await readdir(join(cwd, 'tagreeve/baselines'))).toEqual(['region', 'region.json']);

  // G160-3 end to end: the eu file given by path to a us run exits 2 before the page loads.
  const crossed = await runCli(['run', scenario('region'), '--site', site.url, '--out', join(cwd, 'crossed'), '--config', config, '--region', 'us', '--baseline', file], {}, cwd);
  expect(crossed.code).toBe(2);
  expect(crossed.stderr).toContain('region eu');
  expect(crossed.stderr).toContain('region us');
}, 300_000);

// G160-4
test.each([
  ['an unknown name', ['--region', 'apac'], '--region is not defined. The project config defines eu, us.'],
  ['an uppercase name', ['--region', 'EU'], '--region must be a region name'],
])('%s exits 2 before a browser starts', async (_name, args, message) => {
  const r = await run('region', ['--config', config, ...args]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain(message);
  expect(r.stderr, 'the typed name is not echoed').not.toContain(args[1]!);
});

test('a bad locale or time zone in a preset exits 2 and names the key, not the value', async () => {
  const bad = join(cwd, 'bad-config.yml');
  await writeFile(bad, 'configSchemaVersion: 1\nregions:\n  eu: { locale: de_DE-secret, timezone: Mars/Secret }\n');
  const r = await run('region', ['--config', bad, '--region', 'eu']);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain('regions.eu.locale');
  expect(r.stderr).toContain('regions.eu.timezone');
  expect(r.stderr).not.toContain('secret');
  expect(r.stderr).not.toContain('Secret');
});

test('--region on suite, a region in a scenario and a proxy key exit 2', async () => {
  const onSuite = await runCli(['suite', join(root, 'e2e/suites/clean'), '--site', site.url, '--out', join(cwd, 'suite-out'), '--region', 'eu']);
  expect(onSuite.code).toBe(2);
  expect(onSuite.stderr).toContain('--region is only for run.');
  const inScenario = await run('region-in-options', ['--config', config]);
  expect(inScenario.code).toBe(2);
  expect(inScenario.stderr).toContain('options.region');

  const proxyConfig = join(cwd, 'proxy-config.yml');
  await writeFile(proxyConfig, 'configSchemaVersion: 1\nregions:\n  eu: { locale: de-DE, timezone: Europe/Berlin, proxy: "http://cfguser:cfgpass@proxy.example.test:3128" }\n');
  const withProxy = await run('region', ['--config', proxyConfig, '--region', 'eu']);
  expect(withProxy.code).toBe(2);
  expect(withProxy.stderr).toContain('regions.eu.proxy');
  for (const secret of ['cfgpass', 'cfguser', 'proxy.example.test']) expect(withProxy.stderr).not.toContain(secret);
});
