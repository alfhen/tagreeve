import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseScenario, mergeOptions } from '@tagreeve/expect';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { UsageError } from './args.ts';
import { loadProjectConfig, ProjectConfigLoadError, siteMissingMessage } from './project-config.ts';
import { resolveNetwork, runCommand, warnNetwork, type RunOutcome, type RunSpec } from './run.ts';
import { suiteCommand } from './suite.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();

const original = process.cwd();
let root: string;

beforeEach(async () => {
  root = await tempDir('pw-config-');
  await mkdir(join(root, 'tagreeve'));
  process.chdir(root);
});

afterEach(() => process.chdir(original));

const CONFIG = 'configSchemaVersion: 1\nsite: http://127.0.0.1:9\nout: records\n';

function capture() {
  const err: string[] = [];
  return { io: { stdout: () => undefined, stderr: (t: string) => void err.push(t) }, text: () => err.join('') };
}

const runArgs = {
  command: 'run' as const,
  scenario: 's.yml',
  network: undefined,
  out: undefined,
  seed: undefined,
  headed: false,
  netLog: false,
  autoconsentRules: [],
  gtmOverride: undefined,
  baseline: undefined,
  trackerList: undefined,
  vars: {},
  json: false,
};

const suiteArgs = {
  command: 'suite' as const,
  variants: [{ name: 'published' }],
  network: undefined,
  out: undefined,
  seed: undefined,
  withHandoff: false,
  withTestPayment: false,
  autoconsentRules: [],
  trackerList: undefined,
  vars: {},
  json: false,
};

test('no file in the default place: nothing is loaded', async () => {
  expect(await loadProjectConfig(undefined)).toBeUndefined();
});

test('the default file is read and listed as a default', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  const loaded = await loadProjectConfig(undefined);
  expect(loaded?.config).toMatchObject({ site: 'http://127.0.0.1:9', out: 'records' });
  expect(loaded?.defaultUsed).toEqual({ setting: 'config', path: 'tagreeve/config.yml' });
});

test('--config replaces the default file and is not listed as a default', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await writeFile(join(root, 'other.yml'), 'configSchemaVersion: 1\nsite: http://127.0.0.1:10\n');
  const loaded = await loadProjectConfig('other.yml');
  expect(loaded?.config.site).toBe('http://127.0.0.1:10');
  expect(loaded?.defaultUsed).toBeUndefined();
});

test('a missing --config file is an error that names the file', async () => {
  await expect(loadProjectConfig('nope.yml')).rejects.toThrow(/Cannot read nope\.yml: ENOENT/);
});

test('a config in a parent folder is not read', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await mkdir(join(root, 'sub'));
  process.chdir(join(root, 'sub'));
  expect(await loadProjectConfig(undefined)).toBeUndefined();
});

test('an invalid file is an error with the file, the key and the line, and no value', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), 'configSchemaVersion: 1\ngtmOverride: "gtm_auth=FAKE-AUTH-VALUE"\n');
  const error = await loadProjectConfig(undefined).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ProjectConfigLoadError);
  expect((error as Error).message).toContain('tagreeve/config.yml: line 2, gtmOverride');
  expect((error as Error).message).not.toContain('FAKE-AUTH-VALUE');
});

test('the site message names the config path only when one was read', async () => {
  expect(siteMissingMessage(undefined)).toBe('--site is required');
  await writeFile(join(root, 'tagreeve/config.yml'), 'configSchemaVersion: 1\n');
  expect(siteMissingMessage(await loadProjectConfig(undefined))).toContain('set site in tagreeve/config.yml');
});

test('a scenario with network server and no serverHosts runs on the config hosts and the messages name the config', () => {
  const parsed = parseScenario('start: /\noptions:\n  network: server\nsteps:\n  - visit: /\n');
  const without = capture();
  expect(resolveNetwork({ network: undefined, netLog: false }, parsed, without.io)).toBeUndefined();
  expect(without.text()).toContain('options.serverHosts in the scenario:');
  const named = capture();
  expect(resolveNetwork({ network: undefined, netLog: false }, parsed, named.io, 'tagreeve/config.yml')).toBeUndefined();
  expect(named.text()).toContain('options.serverHosts in the scenario or in tagreeve/config.yml:');

  parsed.options = mergeOptions({ serverHosts: ['sgtm.example.com', '127.0.0.1'] }, parsed.options);
  const ok = capture();
  expect(resolveNetwork({ network: undefined, netLog: false }, parsed, ok.io, 'tagreeve/config.yml')).toBe('server');
  expect(ok.text()).toBe('');
  const warned = capture();
  warnNetwork({ network: undefined }, parsed, warned.io);
  expect(warned.text()).toBe('Warning: server mode. Requests to sgtm.example.com reach the network.\n');
});

test('--server-container outside server mode names the config too', () => {
  const parsed = parseScenario('start: /\nsteps:\n  - visit: /\n');
  const err = capture();
  expect(resolveNetwork({ network: undefined, netLog: false, serverContainer: true }, parsed, err.io, 'tagreeve/config.yml')).toBeUndefined();
  expect(err.text()).toContain('in the scenario or in tagreeve/config.yml');
});

test('run: --allow-test-payment needs --site on the command line, also when the config has a site', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  const err = capture();
  expect(await runCommand({ ...runArgs, allowTestPayment: '127.0.0.1' }, err.io)).toBe(2);
  expect(err.text()).toContain('--allow-test-payment needs --site on the command line');
});

test('run: no site anywhere is a usage error raised before the scenario is read', async () => {
  const error = await runCommand(runArgs, capture().io).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(UsageError);
  expect((error as UsageError).command).toBe('run');
  expect((error as Error).message).toBe('--site is required');
  await writeFile(join(root, 'tagreeve/config.yml'), 'configSchemaVersion: 1\n');
  expect(((await runCommand(runArgs, capture().io).catch((e: unknown) => e)) as Error).message).toContain('--site is required');
});

test('run: the config site is used, so the scenario file is read next', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  const err = capture();
  expect(await runCommand(runArgs, err.io)).toBe(2);
  expect(err.text()).toContain('Cannot read s.yml');
});

test('run: a refused key stops the run and the value is not printed', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), 'configSchemaVersion: 1\nsite: http://127.0.0.1:9\nserverContainerConfig: "gtm_auth=FAKE-AUTH-VALUE"\n');
  const err = capture();
  expect(await runCommand(runArgs, err.io)).toBe(2);
  expect(err.text()).toContain('tagreeve/config.yml: line 3, serverContainerConfig: not allowed');
  expect(err.text()).not.toContain('FAKE-AUTH-VALUE');
});

async function usageMessage(run: Promise<number>): Promise<string> {
  const error = await run.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(UsageError);
  expect((error as UsageError).command).toBe('suite');
  return (error as UsageError).message;
}

test('suite: --allow-test-payment needs --site or --stores on the command line, also when the config has a site', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  const err = capture();
  expect(await usageMessage(suiteCommand({ ...suiteArgs, allowTestPayment: '127.0.0.1' }, err.io))).toContain('--allow-test-payment needs --site or --stores');
});

test('suite: a config site and a default stores.json ask for --site or --stores', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await writeFile(join(root, 'tagreeve/stores.json'), '[]');
  await mkdir(join(root, 'tagreeve/scenarios'));
  const err = capture();
  expect(await usageMessage(suiteCommand(suiteArgs, err.io))).toContain('tagreeve/config.yml sets site and tagreeve/stores.json exists. Give --site or --stores');
});

test('suite: the config site stands in when there is no stores.json', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await mkdir(join(root, 'tagreeve/scenarios'));
  const err = capture();
  expect(await suiteCommand(suiteArgs, err.io)).toBe(2);
  expect(err.text()).toContain('has no .yml or .yaml scenario files');
  expect(err.text()).not.toContain('suite needs a site');
});

const PAYMENT = 'start: /\nsteps:\n  - payment: { provider: shopify-bogus, card: "1" }\nexpect:\n  must: []\n  mustNot: []\n';
const PLAIN = 'start: /\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';
const STRICT = 'start: /\noptions:\n  allowUnknownDestination: false\n  builtins: { sandboxPageUrl: fail }\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';

function stubRun() {
  const specs: RunSpec[] = [];
  const run = async (spec: RunSpec): Promise<RunOutcome> => {
    specs.push(spec);
    return { code: 0, summary: { ok: true, pass: true } as RunOutcome['summary'] };
  };
  return { specs, run };
}

function jsonIo() {
  const out: string[] = [];
  return { io: { stdout: (t: string) => void out.push(t), stderr: () => undefined }, json: () => JSON.parse(out.join('')) as { defaults?: unknown[] } };
}

test('run: --site beats the config site, so --allow-test-payment is checked against the --site host', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), 'configSchemaVersion: 1\nsite: https://config.example.com\n');
  await writeFile(join(root, 's.yml'), PAYMENT);
  const err = capture();
  expect(await runCommand({ ...runArgs, site: 'https://shop.example.com', allowTestPayment: 'config.example.com' }, err.io)).toBe(2);
  expect(err.text()).toContain('--allow-test-payment must name the --site host (shop.example.com).');
});

test('suite: --site beats the config site and a default stores.json', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await writeFile(join(root, 'tagreeve/stores.json'), '[]');
  await mkdir(join(root, 'tagreeve/scenarios'));
  await writeFile(join(root, 'tagreeve/scenarios/a.yml'), PLAIN);
  const stub = stubRun();
  expect(await suiteCommand({ ...suiteArgs, site: 'http://127.0.0.1:10' }, capture().io, stub)).toBe(0);
  expect(stub.specs.map((s) => s.site)).toEqual(['http://127.0.0.1:10']);
});

test('suite: --stores beats the config site and the stores file is read', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await writeFile(join(root, 'bad-stores.json'), '{nope');
  await mkdir(join(root, 'tagreeve/scenarios'));
  await writeFile(join(root, 'tagreeve/scenarios/a.yml'), PLAIN);
  const stub = stubRun();
  const err = capture();
  expect(await suiteCommand({ ...suiteArgs, stores: 'bad-stores.json' }, err.io, stub)).toBe(2);
  expect(err.text()).toContain('bad-stores.json');
  expect(stub.specs).toEqual([]);
});

test('suite: config options merge under each scenario, out gets the dated folder, defaults name the config', async () => {
  await writeFile(
    join(root, 'tagreeve/config.yml'),
    'configSchemaVersion: 1\nsite: http://127.0.0.1:9\nout: records\noptions:\n  allowUnknownDestination: true\n  builtins: { sandboxPageUrl: warn }\n',
  );
  await mkdir(join(root, 'tagreeve/scenarios'));
  await writeFile(join(root, 'tagreeve/scenarios/a.yml'), PLAIN);
  await writeFile(join(root, 'tagreeve/scenarios/b.yml'), STRICT);
  const stub = stubRun();
  const { io, json } = jsonIo();
  expect(await suiteCommand({ ...suiteArgs, json: true }, io, stub)).toBe(0);
  const byName = new Map(stub.specs.map((s) => [s.scenarioName, s]));
  expect(byName.get('a')!.parsed.options.allowUnknownDestination).toBe(true);
  expect(byName.get('a')!.parsed.options.builtins).toEqual({ sandboxPageUrl: 'warn' });
  expect(byName.get('b')!.parsed.options.allowUnknownDestination).toBe(false);
  expect(byName.get('b')!.parsed.options.builtins).toEqual({ sandboxPageUrl: 'fail' });
  expect(byName.get('a')!.out).toMatch(/^records\/\d{4}-\d{2}-\d{2}\/suite_/);
  expect(json().defaults).toContainEqual({ setting: 'config', path: 'tagreeve/config.yml' });
});

test('suite: a config given with --config is not listed as a default', async () => {
  await writeFile(join(root, 'other.yml'), 'configSchemaVersion: 1\nsite: http://127.0.0.1:9\n');
  await mkdir(join(root, 'tagreeve/scenarios'));
  await writeFile(join(root, 'tagreeve/scenarios/a.yml'), PLAIN);
  const { io, json } = jsonIo();
  expect(await suiteCommand({ ...suiteArgs, json: true, config: 'other.yml' }, io, stubRun())).toBe(0);
  expect(json().defaults ?? []).not.toContainEqual(expect.objectContaining({ setting: 'config' }));
});

// O160-5: read-only is refused with server or live mode, a payment step, a handoff step and --allow-test-payment.
const HANDOFF = 'start: /\nsteps:\n  - handoff: log in\nexpect:\n  must: []\n  mustNot: []\n';

test('run --read-only: a payment step, a handoff step and --allow-test-payment exit 2 before the run starts', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  for (const [scenario, extra, message] of [
    [PAYMENT, {}, 'cannot play a payment step'],
    [HANDOFF, {}, 'cannot play a handoff step'],
    [PLAIN, { allowTestPayment: '127.0.0.1' }, '--read-only cannot be used with --allow-test-payment'],
    [PLAIN, { network: 'live' }, '--read-only needs network mode "stub", not "live"'],
    [PLAIN, { network: 'server' }, '--read-only needs network mode "stub", not "server"'],
    ['start: /\noptions:\n  network: server\n', {}, '--read-only needs network mode "stub", not "server"'],
  ] as const) {
    await writeFile(join(root, 's.yml'), scenario);
    const err = capture();
    expect(await runCommand({ ...runArgs, readOnly: true, ...extra }, err.io)).toBe(2);
    expect(err.text()).toContain(message);
  }
});

test('the project config refuses readOnlyAllow and says to set it in a scenario', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG + 'options:\n  readOnlyAllow: ["forms.example.com"]\n');
  await writeFile(join(root, 's.yml'), PLAIN);
  const err = capture();
  expect(await runCommand(runArgs, err.io)).toBe(2);
  expect(err.text()).toContain('readOnlyAllow: not allowed in the project config. Set it in a scenario.');
});

test('suite: a store with readOnly: true refuses --allow-test-payment, and --read-only passes readOnly to every cell', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await mkdir(join(root, 'tagreeve/scenarios'));
  await writeFile(join(root, 'tagreeve/scenarios/a.yml'), PLAIN);
  await writeFile(join(root, 'stores.json'), JSON.stringify({ storesSchemaVersion: 1, stores: [{ name: 'a', site: 'http://127.0.0.1:9', readOnly: true }] }));
  const stores = join(root, 'stores.json');
  expect(await usageMessage(suiteCommand({ ...suiteArgs, stores, allowTestPayment: '127.0.0.1' }, capture().io, { run: stubRun().run }))).toContain('--read-only');

  const { specs, run } = stubRun();
  expect(await suiteCommand({ ...suiteArgs, readOnly: true }, capture().io, { run })).toBe(0);
  expect(specs.map((s) => s.readOnly)).toEqual([true]);
});

test('suite --read-only: a payment step, a handoff step and --allow-test-payment exit 2 before any cell starts', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await mkdir(join(root, 'tagreeve/scenarios'));
  await writeFile(join(root, 'tagreeve/scenarios/ok.yml'), PLAIN);
  for (const [scenario, extra, message] of [
    [PAYMENT, {}, 'cannot play a payment step'],
    [HANDOFF, {}, 'cannot play a handoff step'],
    [PLAIN, { allowTestPayment: '127.0.0.1' }, '--allow-test-payment'],
  ] as const) {
    await writeFile(join(root, 'tagreeve/scenarios/bad.yml'), scenario);
    const { specs, run } = stubRun();
    const out = await usageMessage(suiteCommand({ ...suiteArgs, readOnly: true, ...extra }, capture().io, { run }));
    expect(out).toContain(message);
    expect(specs).toEqual([]);
  }
});

test('suite: a store setting readOnly: true with network live is refused with exit 2', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await mkdir(join(root, 'tagreeve/scenarios'));
  await writeFile(join(root, 'tagreeve/scenarios/a.yml'), PLAIN);
  await writeFile(join(root, 'stores.json'), JSON.stringify({ storesSchemaVersion: 1, stores: [{ name: 'a', site: 'http://127.0.0.1:9', readOnly: true }] }));
  const err = capture();
  const { specs, run } = stubRun();
  expect(await suiteCommand({ ...suiteArgs, stores: join(root, 'stores.json'), network: 'live' }, err.io, { run })).toBe(2);
  expect(err.text()).toContain('--read-only needs network mode "stub", not "live"');
  expect(specs).toEqual([]);
});

test('suite: the coverage notice prints once before the first read-only cell, whatever the store order', async () => {
  await writeFile(join(root, 'tagreeve/config.yml'), CONFIG);
  await mkdir(join(root, 'tagreeve/scenarios'));
  await writeFile(join(root, 'tagreeve/scenarios/a.yml'), PLAIN);
  await writeFile(join(root, 'stores.json'), JSON.stringify({ storesSchemaVersion: 1, stores: [{ name: 'plain', site: 'http://127.0.0.1:9' }, { name: 'ro', site: 'http://127.0.0.1:9', readOnly: true }] }));
  const err = capture();
  const { run } = stubRun();
  const order: string[] = [];
  const wrapped = async (spec: RunSpec, io: Parameters<typeof suiteCommand>[1], beforeRecord?: () => void): Promise<RunOutcome> => {
    beforeRecord?.();
    order.push(spec.readOnly ? 'ro-cell' : 'plain-cell');
    return run(spec);
  };
  await suiteCommand({ ...suiteArgs, stores: join(root, 'stores.json') }, err.io, { run: wrapped });
  expect(order).toEqual(['plain-cell', 'ro-cell']);
  expect(err.text().match(/Read-only run:/g)).toHaveLength(1);
});
