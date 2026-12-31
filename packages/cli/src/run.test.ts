import { chmod, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import type { RunArgs } from './args.ts';
import { parseScenario, serverHostRequestCount } from '@tagreeve/expect';
import { executeRun, idleContainerWarning, prepareServerContainer, resolveNetwork, runCommand, siteHostServerEntry, warnNetwork, type RunSpec } from './run.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();

const failStart = vi.hoisted(() => ({ on: false, message: undefined as string | undefined, seen: undefined as unknown as { start: string; vars: Record<string, string> } | undefined, calls: 0, atRecord: undefined as (() => void) | undefined, containerFail: false, hitWait: false, noRun: false, finished: false, writeFails: false, unreadable: undefined as string | undefined }));

vi.mock('@tagreeve/recorder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tagreeve/recorder')>();
  return {
    ...actual,
    recordScenario: async (opts: Parameters<typeof actual.recordScenario>[0]) => {
      failStart.seen = { start: opts.parsed.start, vars: opts.parsed.vars };
      failStart.calls++;
      failStart.atRecord?.();
      if (failStart.finished) {
        const { createIdentity, newId, RunWriter, readRun } = await import('@tagreeve/core');
        const run = { type: 'run', id: newId('run'), scenario: 's.yaml', site: opts.site, startedAt: 1_700_000_000_000, pingwrightVersion: '0', browser: { name: 'chromium', version: '0' }, networkMode: 'stub', gtmOverride: null, containerVersions: {}, identity: createIdentity(3) } as unknown as import('@tagreeve/core').Run;
        const writer = await RunWriter.create(opts.outDir!, run);
        await writer.close();
        const records = await readRun(writer.path);
        if (failStart.unreadable) {
          // The summary is built from `records`; the file is read again afterwards and no longer parses.
          await writeFile(writer.path, 'not a record\n');
        }
        return { records, path: writer.path } as never;
      }
      if (failStart.containerFail) throw new actual.ServerContainerFailure('container did not start', { path: join(opts.outDir!, 'x.jsonl') } as never);
      if (!failStart.on) return actual.recordScenario(opts);
      const path = join(opts.outDir!, 'failed-start.jsonl');
      const step = JSON.stringify({ type: 'step', index: 0, label: 'start', error: `navigation to ${opts.parsed.start} failed` });
      await writeFile(path, `{"type":"run"}\n${step}\n`);
      const error = new actual.StepError('start', failStart.message ?? `navigation to ${opts.parsed.start} failed`, failStart.hitWait);
      if (!failStart.noRun) error.run = { path } as never;
      throw error;
    },
  };
});

test('--var for an inherited name exits 2 as undeclared', async () => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yaml');
  await writeFile(scenario, 'start: /\nvars:\n  product: tee\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n');
  const err: string[] = [];
  const code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: { constructor: '1' }, out: dir } as unknown as RunArgs, {
    stdout: () => undefined,
    stderr: (t) => err.push(t),
  });
  expect(err.join('')).toContain('--var constructor not declared');
  expect(code).toBe(2);
});

async function netLogRun(options: string, extra: Partial<RunArgs>) {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yaml');
  await writeFile(scenario, `start: /\n${options}steps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n`);
  const err: string[] = [];
  const args = { scenario, site: 'http://127.0.0.1:9', vars: {}, out: dir, netLog: true, gtmOverride: join(dir, 'missing.json'), ...extra } as unknown as RunArgs;
  const code = await runCommand(args, { stdout: () => undefined, stderr: (t) => err.push(t) });
  return { code, err: err.join('') };
}

test('--net-log is refused when the scenario runs in stub mode', async () => {
  const { code, err } = await netLogRun('', {});
  expect(code).toBe(2);
  expect(err).toContain('--net-log needs --network live');
});

test('a scenario with network: live exits 2 and names --network live, also with --network live', async () => {
  for (const extra of [{}, { network: 'live' as const }]) {
    const { code, err } = await netLogRun('options:\n  network: live\n', extra);
    expect(code).toBe(2);
    expect(err).toContain('options.network: live is not allowed in a scenario. Pass --network live on the command line.');
  }
});

test('--net-log with --network live is accepted when the scenario sets no network, and a missing override file is refused with no warning', async () => {
  const { err } = await netLogRun('', { network: 'live' });
  expect(err).not.toContain('--net-log needs --network live');
  expect(err).toContain('Cannot read');
  expect(err).not.toContain('Warning: live mode');
});

function resolve(options: string, args: { network?: RunArgs['network']; netLog?: boolean }) {
  const parsed = parseScenario(`start: /\n${options}steps:\n  - visit: /\n`);
  const err: string[] = [];
  const network = resolveNetwork({ network: args.network, netLog: args.netLog ?? false }, parsed, { stdout: () => undefined, stderr: (t) => err.push(t) });
  return { network, err: err.join('') };
}

test('a mutatePushes step is refused outside stub mode and accepted in it', () => {
  const body = 'start: /\nsteps:\n  - mutatePushes: { drop: [a] }\n';
  for (const network of ['live', 'server'] as const) {
    const err: string[] = [];
    const out = resolveNetwork({ network, netLog: false }, parseScenario(body), { stdout: () => undefined, stderr: (t) => err.push(t) });
    expect(out).toBeUndefined();
    expect(err.join('')).toContain(`A mutatePushes step needs network mode "stub", not "${network}"`);
  }
  expect(resolveNetwork({ network: undefined, netLog: false }, parseScenario(body), { stdout: () => undefined, stderr: () => undefined })).toBe('stub');
});

test('--network server without serverHosts is refused and says what to set', () => {
  const { network, err } = resolve('', { network: 'server' });
  expect(network).toBeUndefined();
  expect(err).toContain('options.serverHosts');
});

test('server mode with a loopback host is accepted without a warning', () => {
  const { network, err } = resolve('options:\n  serverHosts: [127.0.0.1]\n', { network: 'server' });
  expect(network).toBe('server');
  expect(err).toBe('');
});

test('resolveNetwork prints no warning, and warnNetwork prints it', () => {
  const server = resolve('options:\n  network: server\n  serverHosts: [sgtm.example.com]\n', {});
  expect(server.network).toBe('server');
  expect(server.err).toBe('');
  const live = resolve('', { network: 'live' });
  expect(live.network).toBe('live');
  expect(live.err).toBe('');
  expect(warned('options:\n  network: server\n  serverHosts: [sgtm.example.com]\n', {})).toBe(PLAIN);
  expect(warned('', { network: 'live' })).toBe(LIVE);
});

const PLAIN = 'Warning: server mode. Requests to sgtm.example.com reach the network.\n';
const CONTAINER =
  'Warning: server mode. Of the requests to sgtm.example.com, library loads and script, stylesheet, font and document loads reach the network. The other requests go to the local container.\n';
const LIVE = 'Warning: live mode. Hits reach real vendor accounts.\n';

function warned(options: string, args: { network?: RunArgs['network']; serverContainer?: boolean }) {
  const parsed = parseScenario(`start: /\n${options}steps:\n  - visit: /\n`);
  const err: string[] = [];
  warnNetwork(args, parsed, { stdout: () => undefined, stderr: (t) => err.push(t) });
  return err.join('');
}

test('--net-log stays live-only in server mode', () => {
  const { network, err } = resolve('options:\n  serverHosts: [127.0.0.1]\n', { network: 'server', netLog: true });
  expect(network).toBeUndefined();
  expect(err).toContain('--net-log needs --network live');
});

const FAKE_CONFIG = Buffer.from('id=GTM-PWTEST1&env=1&auth=pw-fixture-auth').toString('base64');

async function fakeDockerPath(body: string): Promise<string> {
  const dir = await tempDir('pw-docker-');
  const bin = join(dir, 'docker');
  await writeFile(bin, `#!/bin/sh\n${body}\n`);
  await chmod(bin, 0o755);
  return dir;
}

async function prepare(args: Parameters<typeof prepareServerContainer>[0], hosts: string[], env: NodeJS.ProcessEnv) {
  const err: string[] = [];
  const spec = await prepareServerContainer(args, hosts, { stdout: () => undefined, stderr: (t) => err.push(t) }, env);
  return { spec, err: err.join('') };
}

test('--server-container is refused outside server mode', () => {
  const parsed = parseScenario('start: /\noptions:\n  serverHosts: [127.0.0.1]\nsteps:\n  - visit: /\n');
  const err: string[] = [];
  const network = resolveNetwork({ network: undefined, netLog: false, serverContainer: true }, parsed, { stdout: () => undefined, stderr: (t) => err.push(t) });
  expect(network).toBeUndefined();
  expect(err.join('')).toContain('--server-container needs --network server');
});

test('--server-container is accepted in server mode', () => {
  const parsed = parseScenario('start: /\noptions:\n  network: server\n  serverHosts: [127.0.0.1]\nsteps:\n  - visit: /\n');
  expect(resolveNetwork({ network: undefined, netLog: false, serverContainer: true }, parsed, { stdout: () => undefined, stderr: () => undefined })).toBe('server');
});

test('a run without the flag never reads the config or the seam', async () => {
  const { spec, err } = await prepare({ serverContainerConfig: '/does/not/exist' }, ['127.0.0.1'], { TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: 'not-a-url' });
  expect(spec).toBeNull();
  expect(err).toBe('');
});

test('the config comes from the environment variable and is validated before any browser starts', async () => {
  const docker = await fakeDockerPath('exit 0');
  const ok = await prepare({ serverContainer: true }, ['sgtm.example.com'], { TAGREEVE_SERVER_CONTAINER_CONFIG: FAKE_CONFIG, PATH: docker });
  expect(ok.spec).toMatchObject({ configSource: { kind: 'env' } });
  const missing = await prepare({ serverContainer: true }, ['sgtm.example.com'], {});
  expect(missing.spec).toBeUndefined();
  expect(missing.err).toContain('TAGREEVE_SERVER_CONTAINER_CONFIG');
  const bad = await prepare({ serverContainer: true }, ['sgtm.example.com'], { TAGREEVE_SERVER_CONTAINER_CONFIG: 'pw-not-a-config' });
  expect(bad.spec).toBeUndefined();
  expect(bad.err).toContain('base64');
  expect(bad.err).not.toContain('pw-not-a-config');
});

test('a config file readable by others is refused and the message holds neither the config nor the path', async () => {
  const dir = await tempDir('pw-config-');
  const file = join(dir, 'secret-name-config.txt');
  await writeFile(file, FAKE_CONFIG);
  await chmod(file, 0o644);
  const open = await prepare({ serverContainer: true, serverContainerConfig: file }, ['sgtm.example.com'], {});
  expect(open.spec).toBeUndefined();
  expect(open.err).toContain('mode 0600');
  expect(open.err).not.toContain(FAKE_CONFIG);
  expect(open.err).not.toContain('secret-name');
  await chmod(file, 0o600);
  expect((await prepare({ serverContainer: true, serverContainerConfig: file }, ['sgtm.example.com'], { PATH: await fakeDockerPath('exit 0') })).spec).toMatchObject({ configSource: { kind: 'file', path: file } });
  expect((await prepare({ serverContainer: true, serverContainerConfig: join(dir, 'missing.txt') }, ['sgtm.example.com'], {})).spec).toBeUndefined();
});

test('the stand-in seam needs no config, and a bad seam value exits 2 without printing it', async () => {
  const env = { TAGREEVE_TEST_SERVER_CONTAINER_CMD: join(await fakeDockerPath('exit 0'), 'docker') };
  expect((await prepare({ serverContainer: true }, ['127.0.0.1'], env)).spec).toMatchObject({ configSource: { kind: 'env' } });
  const hosted = await prepare({ serverContainer: true }, ['sgtm.example.com'], env);
  expect(hosted.spec).toBeUndefined();
  expect(hosted.err).toContain('loopback');
  const upstream = await prepare({ serverContainer: true }, ['127.0.0.1'], { ...env, TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: 'http://pw-secret-host.example.com' });
  expect(upstream.spec).toBeUndefined();
  expect(upstream.err).not.toContain('pw-secret-host');
});

test('without Docker the check exits before any browser, names the install page and holds no config', async () => {
  const empty = await tempDir('pw-nodocker-');
  const r = await prepare({ serverContainer: true }, ['sgtm.example.com'], { TAGREEVE_SERVER_CONTAINER_CONFIG: FAKE_CONFIG, PATH: empty });
  expect(r.spec).toBeUndefined();
  expect(r.err).toContain('Docker is needed for --server-container');
  expect(r.err).toContain('https://docs.docker.com/get-docker/');
  expect(r.err).not.toContain(FAKE_CONFIG);
});

test('a missing image exits before any browser and names the build command', async () => {
  const docker = await fakeDockerPath('[ "$1" = image ] && exit 1\necho 27.0.0');
  const r = await prepare({ serverContainer: true }, ['sgtm.example.com'], { TAGREEVE_SERVER_CONTAINER_CONFIG: FAKE_CONFIG, PATH: docker });
  expect(r.spec).toBeUndefined();
  expect(r.err).toContain('tagreeve server-container build');
});

test('a bad digest override of the base image exits 2', async () => {
  const r = await prepare({ serverContainer: true }, ['sgtm.example.com'], { TAGREEVE_SERVER_CONTAINER_CONFIG: FAKE_CONFIG, TAGREEVE_SERVER_CONTAINER_BASE: 'not-a-digest' });
  if (process.arch !== 'arm64') {
    expect(r.spec).toBeUndefined();
    expect(r.err).toContain('TAGREEVE_SERVER_CONTAINER_BASE');
  }
});

test('canaries refuse a start URL whose variable resolves to a canary name, and allow a case variant', async () => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yaml');
  await writeFile(scenario, 'start: /plain/product?{key}=pw-1\nvars: { key: gclid }\noptions: { canaries: true }\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n');
  const err: string[] = [];
  const code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
  expect(code).toBe(2);
  expect(err.join('')).toContain('already holds the gclid parameter');
  await writeFile(scenario, 'start: /plain/product?GCLID=pw-1\noptions: { canaries: true }\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n');
  const err2: string[] = [];
  failStart.on = true;
  try {
    await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err2.push(t) });
  } finally {
    failStart.on = false;
  }
  expect(err2.join('')).not.toContain('already holds');
});

test.each(['gclid', 'ttclid'])('canaries refuse a start URL that holds %s, name it and echo no value', async (name) => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yaml');
  const start = `/plain/product?${name}=pw-1`;
  await writeFile(scenario, `start: ${start}\noptions: { canaries: true }\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n`);
  const text = await readFile(scenario, 'utf8');
  expect(text).toContain('pw-1');
  expect(text.split('\n')[0]).toBe(`start: ${start}`);
  const err: string[] = [];
  const code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
  const out = err.join('');
  expect(code).toBe(2);
  expect(out).toContain(name);
  for (const leak of ['pw-1', start, `http://127.0.0.1:9${start}`, `?${name}=`, 'unknown option', 'Run failed']) expect(out).not.toContain(leak);
});

test('a failed start visit of a canary run prints and records no canary value', async () => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yml');
  await writeFile(scenario, 'start: /plain/product\noptions: { canaries: true, seed: 7 }\nsteps:\n  - wait: 1s\nexpect:\n  must: []\n  mustNot: []\n');
  const err: string[] = [];
  failStart.on = true;
  let code: number;
  try {
    code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
  } finally {
    failStart.on = false;
  }
  expect(code).toBe(2);
  expect(err.join('')).not.toContain('TEST-');
  const file = (await readdir(dir)).find((f) => f.endsWith('.jsonl'))!;
  const lines = (await readFile(join(dir, file), 'utf8')).split('\n').filter(Boolean);
  expect((JSON.parse(lines[0]!) as { canaries?: unknown[] }).canaries).toHaveLength(6);
  expect(lines.filter((l) => l.startsWith('{"type":"step"')).join('')).not.toContain('TEST-');
});

test('a failed canary run names the base64 forms of a canary value too', async () => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yml');
  await writeFile(scenario, 'start: /plain/product\noptions: { canaries: true, seed: 7 }\nsteps:\n  - wait: 1s\nexpect:\n  must: []\n  mustNot: []\n');
  const value = 'TEST-GCLID-7-RUN-0001';
  const forms = [Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64url')];
  const err: string[] = [];
  failStart.message = `evaluate threw ${forms.join(' and ')}`;
  failStart.on = true;
  try {
    await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
  } finally {
    failStart.on = false;
    failStart.message = undefined;
  }
  const out = err.join('');
  for (const form of forms) expect(out).not.toContain(form);
  expect(out).toContain('(url param gclid)');
});

test('a canary run whose var value holds a placeholder plants the canaries on the fully filled start', async () => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yml');
  await writeFile(scenario, 'start: /p/{key}\nvars:\n  key: x\n  next: y\noptions: { canaries: true, seed: 7 }\nsteps:\n  - wait: 1s\nexpect:\n  must: []\n  mustNot: []\n');
  failStart.on = true;
  failStart.seen = undefined;
  try {
    await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: { key: '{next}' }, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: () => undefined });
  } finally {
    failStart.on = false;
  }
  const seen = failStart.seen as { start: string } | undefined;
  expect(seen?.start.startsWith('/p/y?gclid=')).toBe(true);
});

test('a canary run runs a var value that holds a placeholder and a #, with the canaries before the #', async () => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yml');
  await writeFile(scenario, "start: /p/{key}\nvars:\n  key: '{next}'\n  next: 'y#z'\noptions: { canaries: true, seed: 7 }\nsteps:\n  - wait: 1s\nexpect:\n  must: []\n  mustNot: []\n");
  expect(parseScenario(await readFile(scenario, 'utf8')).vars.next).toContain('#');
  const err: string[] = [];
  failStart.on = true;
  failStart.seen = undefined;
  try {
    await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
  } finally {
    failStart.on = false;
  }
  const start = (failStart.seen as { start: string } | undefined)?.start;
  expect(err.join('')).not.toContain('fragment');
  expect(start?.startsWith('/p/y?gclid=')).toBe(true);
  expect(start?.endsWith('#z')).toBe(true);
});

const CANARY_TAIL = 'options: { canaries: true, seed: 7 }\nsteps:\n  - wait: 1s\nexpect:\n  must: []\n  mustNot: []\n';

async function canaryRun(head: string, check: (text: string) => void, stopAtStart = true) {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yml');
  await writeFile(scenario, head + CANARY_TAIL);
  check(await readFile(scenario, 'utf8'));
  const err: string[] = [];
  failStart.on = stopAtStart;
  failStart.seen = undefined;
  let code: number;
  try {
    code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
  } finally {
    failStart.on = false;
  }
  return { code, err: err.join(''), start: (failStart.seen as { start: string } | undefined)?.start };
}

test.each([['tab', '\\t', '\t'], ['newline', '\\n', '\n'], ['carriage return', '\\r', '\r']])('canaries refuse a start URL with a raw %s inside a reserved name', async (_label, escape, raw) => {
  const r = await canaryRun(`start: "/plain/product?gc${escape}lid=pw-1"\n`, (text) => {
    expect(parseScenario(text).start).toContain(`gc${raw}lid`);
  });
  expect(r.code).toBe(2);
  expect(r.err).toContain('already holds the gclid parameter');
  expect(r.err).not.toContain('pw-1');
});

test.each([
  ['a percent-encoded tab', '/plain/product?gc%09lid=pw-1', '%09'],
  ['a name that is not reserved after the strip', '"/plain/product?gc\\tlidx=pw-1"', '\tlidx'],
])('canaries do not refuse a start URL with %s', async (_label, start, held) => {
  const r = await canaryRun(`start: ${start}\n`, (text) => {
    expect(parseScenario(text).start).toContain(held);
  });
  expect(r.err).not.toContain('already holds');
  expect(r.start).toBeDefined();
});

const refillVars = (next: string) => `vars:\n  key: '{next}'\n  next: ${next}\n  other: 'a#b'\n`;

test('a canary run with nested vars does not refuse a # in a variable the start URL does not use', async () => {
  const r = await canaryRun(`start: /p/{key}\n${refillVars('y')}`, (text) => {
    expect(parseScenario(text).vars.other).toContain('#');
  });
  expect(r.err).not.toContain('fragment');
  expect(r.start?.startsWith('/p/y?gclid=')).toBe(true);
});

test.each([
  ['a # in a variable the start uses directly', `start: /p/{key}/{other}\n${refillVars('y')}`, 'other'],
  ['a # reached through another variable', `start: /p/{key}\nvars:\n  key: '{next}'\n  next: 'y#z'\n`, 'next'],
])('a canary run with nested vars and %s keeps the canaries before the #', async (_label, head, name) => {
  const r = await canaryRun(head, (text) => {
    expect(parseScenario(text).vars[name]).toContain('#');
  });
  expect(r.err).not.toContain('fragment');
  expect(r.start).toContain('?gclid=');
  expect(r.start?.indexOf('?gclid=')).toBeLessThan(r.start!.indexOf('#'));
});

test('the gclid refusal sees a start that is filled through a nested variable', async () => {
  const r = await canaryRun('start: "/p?{q}"\nvars:\n  q: \'{r}\'\n  r: \'gclid=pw-1\'\n', (text) => {
    expect(parseScenario(text).vars.r).toBe('gclid=pw-1');
  }, false);
  expect(r.code).toBe(2);
  expect(r.err).toContain('already holds the gclid parameter');
  expect(r.err).not.toContain('pw-1');
});

const CYCLE = "vars:\n  loopone: 'pw-v1-{looptwo}'\n  looptwo: 'pw-v2-{loopone}'\n";

test.each([
  ['the start', `start: /p/{loopone}\n${CYCLE}`, '  - wait: 1s\n', {}, /start/],
  ['a visit step', `start: /\n${CYCLE}`, '  - wait: 1s\n  - visit: /p/{loopone}\n', {}, /steps\[1\]/],
  ['the start, made by a --var value', "start: /p/{loopone}\nvars:\n  loopone: 'pw-v1-{looptwo}'\n  looptwo: 'pw-v2'\n", '  - wait: 1s\n', { looptwo: '{loopone}' }, /start/],
])('a variable cycle in %s exits 2 before the recorder starts, with no value', async (_label, head, steps, cliVars, where) => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yml');
  await writeFile(scenario, `${head}steps:\n${steps}expect:\n  must: []\n  mustNot: []\n`);
  expect((await readFile(scenario, 'utf8')) + JSON.stringify(cliVars)).toContain('pw-v1-');
  const err: string[] = [];
  failStart.on = true;
  failStart.seen = undefined;
  let code: number;
  try {
    code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: cliVars, out: dir } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
  } finally {
    failStart.on = false;
  }
  const out = err.join('');
  expect(code).toBe(2);
  expect(failStart.seen).toBeUndefined();
  expect(out).toContain('loopone');
  expect(out).toContain('looptwo');
  expect(out).toMatch(where);
  expect(out).not.toContain('pw-v1-');
  expect(out).not.toContain('pw-v2');
});

test('with no refill a direct # variable is not refused and the canaries go before the #', async () => {
  const r = await canaryRun('start: "/p?x={frag}"\nvars:\n  frag: \'a#b\'\n', (text) => {
    expect(parseScenario(text).vars.frag).toContain('#');
  });
  expect(r.err).not.toContain('fragment');
  expect(r.start?.startsWith('/p?x=a&gclid=')).toBe(true);
  expect(r.start?.endsWith('#b')).toBe(true);
});

async function warnRun(head: string, steps: string, extra: Record<string, unknown> = {}, cliVars: Record<string, string> = {}, file?: string) {
  const dir = await tempDir('pw-run-');
  const scenario = file ?? join(dir, 's.yml');
  if (!file) await writeFile(scenario, `${head}steps:\n${steps}expect:\n  must: []\n  mustNot: []\n`);
  const err: string[] = [];
  const out: string[] = [];
  failStart.on = true;
  failStart.seen = undefined as typeof failStart.seen;
  let code: number;
  try {
    code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: cliVars, out: dir, ...extra } as unknown as RunArgs, { stdout: (t) => out.push(t), stderr: (t) => err.push(t) });
  } finally {
    failStart.on = false;
  }
  const lines = err.join('').split('\n');
  return { code, err: err.join(''), out: out.join(''), warnings: lines.filter((l) => l.startsWith('Warning: ')), seen: failStart.seen };
}

const WAIT = '  - wait: 1s\n';

test('only a wait: { hit } timeout exits 1, with or without the written record, and every other step failure exits 2', async () => {
  const head = 'start: /\n';
  const other = await warnRun(head, WAIT);
  expect(other.code).toBe(2);
  expect(other.err).toContain('Record: ');
  try {
    failStart.hitWait = true;
    const written = await warnRun(head, WAIT);
    expect(written.code).toBe(1);
    expect(written.err).toContain('Record: ');
    failStart.noRun = true;
    const unwritten = await warnRun(head, WAIT);
    expect(unwritten.code).toBe(1);
    expect(unwritten.err).not.toContain('Record: ');
  } finally {
    failStart.hitWait = false;
    failStart.noRun = false;
  }
});

test('an undeclared {name} in a variable value exits 2 before the recorder starts', async () => {
  const head = 'start: "{path}"\nvars:\n  path: /collections/{nope}\n';
  const r = await warnRun(head, WAIT);
  expect(r.code).toBe(2);
  expect(r.err).toBe('start: variable path uses {nope} but vars has no "nope".\n');
  expect(r.seen).toBeUndefined();
  const k = await warnRun(`${head}options:\n  canaries: true\n  seed: 7\n`, WAIT);
  expect(k.code).toBe(2);
  expect(k.seen).toBeUndefined();
});

test('the error names steps[N] for a visit path, and a --var or store override brings it in the same way', async () => {
  const a = await warnRun('start: /\nvars:\n  path: /collections/{nope}\n', `${WAIT}  - visit: "{path}"\n`);
  expect(a.code).toBe(2);
  expect(a.err).toBe('steps[1]: variable path uses {nope} but vars has no "nope".\n');
  expect(a.seen).toBeUndefined();
  const text = 'start: "{path}"\nvars:\n  path: /c/plain\n';
  expect(parseScenario(`${text}steps:\n${WAIT}`).vars.path).not.toContain('{nope}');
  const b = await warnRun(text, WAIT, {}, { path: '/c/{nope}' });
  expect(b.code).toBe(2);
  expect(b.err).toBe('start: variable path uses {nope} but vars has no "nope".\n');
  expect(b.seen).toBeUndefined();
  // A store override reaches executeRun as a changed parsed.vars, like a --var value.
  const dir = await tempDir('pw-run-');
  const store = parseScenario(`${text}steps:\n${WAIT}expect:\n  must: []\n  mustNot: []\n`);
  failStart.on = true;
  failStart.seen = undefined as typeof failStart.seen;
  const err: string[] = [];
  let outcome;
  try {
    outcome = await executeRun(
      { parsed: { ...store, vars: { ...store.vars, path: '/c/pw-store-7/{nope}' } }, site: 'http://127.0.0.1:9', out: dir, scenarioName: 's' } as unknown as RunSpec,
      { stdout: () => undefined, stderr: (t) => err.push(t) },
    );
  } finally {
    failStart.on = false;
  }
  expect(outcome.code).toBe(2);
  expect(err.join('')).toBe('start: variable path uses {nope} but vars has no "nope".\n');
  expect(failStart.seen).toBeUndefined();
});

test('the error holds no value but the undeclared name', async () => {
  const a = await warnRun('start: "{path}"\nvars:\n  path: /pw-marker-7/{nope}\n', WAIT);
  expect(a.code).toBe(2);
  expect(a.err).not.toContain('pw-marker-7');
  expect(a.out).not.toContain('pw-marker-7');
  const b = await warnRun('start: "{path}"\nvars:\n  path: /c\n', WAIT, {}, { path: '/pw-cli-9/{nope}' });
  expect(b.code).toBe(2);
  expect(b.err).not.toContain('pw-cli-9');
  expect(b.err).toContain('variable path uses {nope}');
});

test('no warning for a declared nested variable, and the parser exit is unchanged', async () => {
  const head = 'start: "{path}"\nvars:\n  path: /collections/{known}\n  known: shirts\n';
  expect(parseScenario(`${head}steps:\n${WAIT}`).vars.path).toContain('{known}');
  const a = await warnRun(head, WAIT);
  expect(a.warnings).toEqual([]);
  expect(a.code).toBe(2);
  const text = 'start: "/x/{nope}"\nvars:\n  path: /c\n';
  expect(text).toContain('{nope}');
  const b = await warnRun(text, WAIT);
  expect(b.code).toBe(2);
  expect(b.err).toContain('uses {nope} but vars has no "nope"');
  expect(b.seen).toBeUndefined();
  expect(b.warnings).toEqual([]);
});

test('only a variable that supplies the start and holds the placeholder is named', async () => {
  const un = await warnRun('start: "{path}"\nvars:\n  path: /c/plain\n  spare: /s/{nope}\n', WAIT);
  expect(un.seen!.vars.spare).toContain('{nope}');
  expect(un.err).not.toContain('uses {');
  // Code 2 comes from the mocked recorder failing in warnRun. The run started, so the check did not stop it.
  expect(un.code).toBe(2);
  const head = 'start: "{a}"\nvars:\n  a: "{b}"\n  b: /x/{nope}\n';
  const nested = await warnRun(head, WAIT);
  expect(nested.code).toBe(2);
  expect(nested.err).toBe('start: variable b uses {nope} but vars has no "nope".\n');
  expect(nested.seen).toBeUndefined();
  const whole = await warnRun('start: "{path}"\nvars:\n  path: "{nope}"\n', WAIT);
  expect(whole.err).toBe('start: variable path uses {nope} but vars has no "nope".\n');
  const proto = await warnRun('start: "{path}"\nvars:\n  path: /c/{constructor}\n', WAIT);
  expect(proto.err).toBe('start: variable path uses {constructor} but vars has no "constructor".\n');
});

test('one error line for each variable, placeholder and place, and no value on stdout with --json', async () => {
  const a = await warnRun('start: "{path}{path}"\nvars:\n  path: /c/{nope}/{nope}\n', `${WAIT}  - visit: "{path}"\n`);
  expect(a.err.split('\n').filter(Boolean).sort()).toEqual(['start: variable path uses {nope} but vars has no "nope".', 'steps[1]: variable path uses {nope} but vars has no "nope".']);
  const b = await warnRun('start: "{path}"\nvars:\n  path: /c/{nope}/{nada}\n', WAIT);
  expect(b.err.split('\n').filter(Boolean)).toHaveLength(2);
  const c = await warnRun('start: "{path}"\nvars:\n  path: /collections/{nope}\n', WAIT, { json: true });
  expect(c.code).toBe(2);
  expect(c.out).not.toContain('{nope}');
});

test('the real scenario tiles-any.yml exits 2 only for a --var value with an undeclared name', async () => {
  const file = join(process.cwd(), 'e2e/scenarios/tiles-any.yml');
  const a = await warnRun('', '', {}, {}, file);
  expect(a.err).not.toContain('uses {');
  expect(a.seen!.start).toBe('/tiles?theme={theme}');
  expect(a.code).toBe(2);
  const b = await warnRun('', '', {}, { theme: 'radio-pw-cli-9-{nope}' }, file);
  expect(b.code).toBe(2);
  expect(b.err).toBe('start: variable theme uses {nope} but vars has no "nope".\n');
  expect(b.seen).toBeUndefined();
});

test('warnNetwork texts for a hosted host with and without --server-container, a prefix and a loopback host', () => {
  const server = (hosts: string, serverContainer: boolean) => warned(`options:\n  network: server\n  serverHosts: [${hosts}]\n`, { serverContainer });
  expect(server('sgtm.example.com', true)).toBe(CONTAINER);
  expect(server('sgtm.example.com', false)).toBe(PLAIN);
  expect(server('shop.example/path', false)).toBe('Warning: server mode. Requests to shop.example/path reach the network.\n');
  expect(server('sgtm.example.com, 127.0.0.1', false)).toBe(PLAIN);
  expect(server('127.0.0.1', false)).toBe('');
  expect(server('127.0.0.1/path', false)).toBe('');
  expect(warned('', { network: 'live' })).toBe(LIVE);
});

describe('idleContainerWarning', () => {
  const container = { image: 'ok', startedAt: 0, requests: 0, passThrough: { serverjs: 0, config: 0, destination: 0 }, refused: 0, unlinked: 0 };
  const one = 'No request reached the server container. No request to serverHosts (old.shop.example) was routed to it. Check that the site still sends to that host.';
  const request = { type: 'request', id: 'request_idle1', method: 'POST', resourceType: 'fetch', url: 'https://old.shop.example/g/collect', outcome: 'stubbed' };
  const records = (run: object = {}, requests: object[] = []) => ({ run: { type: 'run', serverContainer: container, ...run }, requests }) as unknown as Parameters<typeof idleContainerWarning>[0];

  test('names the host of one pattern', () => {
    const r = records();
    expect(r.run.serverContainer).toBeDefined();
    expect(r.run.serverContainer!.error).toBeUndefined();
    expect(r.requests).toEqual([]);
    expect(idleContainerWarning(r, ['old.shop.example'])).toBe(one);
  });

  test('names several patterns and says those hosts', () => {
    expect(idleContainerWarning(records(), ['old.shop.example', '*.shop.example'])).toBe(
      'No request reached the server container. No request to serverHosts (old.shop.example, *.shop.example) was routed to it. Check that the site still sends to those hosts.',
    );
  });

  test('a routed request gives no warning', () => {
    const r = records({}, [request]);
    expect(r.requests[0]).toMatchObject({ type: 'request', method: 'POST', resourceType: 'fetch', url: 'https://old.shop.example/g/collect', outcome: 'stubbed' });
    expect(r.requests[0]).not.toHaveProperty('captured');
    expect(serverHostRequestCount(r.requests, ['old.shop.example'])).toBe(1);
    expect(idleContainerWarning(r, ['old.shop.example'])).toBeUndefined();
  });

  test('a container that failed gives no warning', () => {
    const r = records({ serverContainer: { ...container, error: 'exited' } });
    expect(r.run.serverContainer!.error).toBe('exited');
    expect(idleContainerWarning(r, ['old.shop.example'])).toBeUndefined();
  });

  test('a run with no container gives no warning', () => {
    const r = { run: { type: 'run' }, requests: [] } as unknown as Parameters<typeof idleContainerWarning>[0];
    expect(r.run.serverContainer).toBeUndefined();
    expect(idleContainerWarning(r, ['old.shop.example'])).toBeUndefined();
  });

  test('a reject cell adds the sentence, an accept cell and no cell do not', () => {
    const reject = idleContainerWarning(records({ consentCell: 'reject' }), ['old.shop.example']);
    expect(reject).toBe(`${one} A reject cell may send nothing by design.`);
    const accept = records({ consentCell: 'accept' });
    const none = records();
    expect(accept.run.consentCell).toBe('accept');
    expect(none.run.consentCell).toBeUndefined();
    expect(idleContainerWarning(accept, ['old.shop.example'])).not.toContain('reject cell');
    expect(idleContainerWarning(none, ['old.shop.example'])).not.toContain('reject cell');
  });
});

describe('siteHostServerEntry', () => {
  test.each([
    [['shop.example'], 'https://shop.example/', 'shop.example'],
    [['*.shop.example'], 'https://www.shop.example/', '*.shop.example'],
    [['::1'], 'http://[::1]:4000/', '::1'],
  ])('%j on %s gives %j', (hosts, site, expected) => {
    expect(siteHostServerEntry(hosts, site)).toBe(expected);
  });

  test.each([
    [['shop.example'], 'https://www.shop.example/'],
    [['shop.example/path'], 'https://shop.example/'],
    [['sgtm.shop.example'], 'https://shop.example/'],
  ])('%j on %s gives undefined', (hosts, site) => {
    expect(hosts[0]!.includes('/') || new URL(site).hostname !== hosts[0]).toBe(true);
    expect(siteHostServerEntry(hosts, site)).toBeUndefined();
  });
});

describe('--server-container with a bare serverHosts entry that is the site host', () => {
  const scenarioOf = (hosts: string) => `start: /\noptions:\n  network: server\n  serverHosts: [${hosts}]\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n`;
  const DECISION =
    'options.serverHosts lists the site host shop.example without a path. --server-container would send every request to the site, the cart included, to the local container. Name the path the container is served under, such as shop.example/path.';

  async function runWith(hosts: string, extra: Partial<RunArgs>, site = 'https://shop.example/') {
    const dir = await tempDir('pw-run-');
    const scenario = join(dir, 's.yaml');
    await writeFile(scenario, scenarioOf(hosts));
    const err: string[] = [];
    const args = { scenario, site, vars: {}, out: dir, gtmOverride: join(dir, 'missing.json'), ...extra } as unknown as RunArgs;
    const code = await runCommand(args, { stdout: () => undefined, stderr: (t) => err.push(t) });
    return { code, err: err.join('') };
  }

  test('is refused with exit 2 before the container config is read and before the override', async () => {
    const r = await runWith('shop.example', { serverContainer: true });
    expect(r.code).toBe(2);
    expect(r.err).toContain(DECISION);
    expect(r.err).not.toContain('Cannot read');
    expect(r.err).not.toContain('--server-container needs the container config');
  });

  test('is kept without --server-container', async () => {
    const r = await runWith('shop.example', {});
    expect(r.code).toBe(2);
    expect(r.err).toContain('Cannot read');
    expect(r.err).not.toContain('lists the site host');
    expect(r.err).not.toContain('is not a valid scenario');
    expect(r.err).toContain('Cannot read');
  });

  test('a prefixed entry is not refused', async () => {
    const saved = process.env.TAGREEVE_SERVER_CONTAINER_CONFIG;
    delete process.env.TAGREEVE_SERVER_CONTAINER_CONFIG;
    try {
      const r = await runWith('shop.example/path', { serverContainer: true });
      expect(r.code).toBe(2);
      expect(r.err).not.toContain('lists the site host');
      expect(r.err).toContain('--server-container needs the container config');
    } finally {
      if (saved === undefined) delete process.env.TAGREEVE_SERVER_CONTAINER_CONFIG;
      else process.env.TAGREEVE_SERVER_CONTAINER_CONFIG = saved;
    }
  });

  test('the message holds the entry and the host only, never the site path, query or config', async () => {
    const site = 'https://shop.example.com/some/path?token=abc';
    expect(site).toContain('/some/path');
    expect(site).toContain('token=abc');
    expect(Buffer.from(FAKE_CONFIG, 'base64').toString()).toContain('pw-fixture-auth');
    vi.stubEnv('TAGREEVE_SERVER_CONTAINER_CONFIG', FAKE_CONFIG);
    vi.stubEnv('PATH', await tempDir('pw-nodocker-'));
    try {
      const r = await runWith('shop.example.com', { serverContainer: true }, site);
      expect(r.code).toBe(2);
      expect(r.err).toContain('the site host shop.example.com without a path');
      for (const text of ['Docker is needed for --server-container', '/some/path', 'token=abc', FAKE_CONFIG, 'pw-fixture-auth']) expect(r.err).not.toContain(text);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('idleContainerWarning with a prefix', () => {
  const container = { image: 'ok', startedAt: 0, requests: 0, passThrough: { serverjs: 0, config: 0, destination: 0 }, refused: 0, unlinked: 0 };
  const records = (url: string) =>
    ({ run: { type: 'run', serverContainer: container }, requests: [{ type: 'request', id: 'request_idle2', method: 'GET', resourceType: 'fetch', url, outcome: 'stubbed' }] }) as unknown as Parameters<typeof idleContainerWarning>[0];

  test('names the entry as written and no request path or query', () => {
    const outside = records('https://shop.example/cart/add.js?x=1');
    expect(new URL(outside.requests[0]!.url).host).toBe('shop.example');
    const warning = idleContainerWarning(outside, ['shop.example/path'])!;
    expect(warning).toContain('serverHosts (shop.example/path)');
    expect(warning).not.toContain('/cart');
    expect(warning).not.toContain('x=1');
  });

  test('a request under the prefix gives no warning', () => {
    expect(idleContainerWarning(records('https://shop.example/path/g/collect'), ['shop.example/path'])).toBeUndefined();
  });
});

describe('network warnings come after the startup checks', () => {
  const HOSTED = 'options:\n  network: server\n  serverHosts: [sgtm.example.com]\n';
  const body = 'steps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';
  const SITE = 'https://shop.example';

  async function start(text: string, extra: Partial<RunArgs>, env: Record<string, string | undefined> = {}) {
    const dir = await tempDir('pw-run-');
    const scenario = join(dir, 's.yaml');
    await writeFile(scenario, text);
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
    const args = { scenario, site: SITE, vars: {}, out: dir, ...extra } as unknown as RunArgs;
    const err: string[] = [];
    const atRecord: string[] = [];
    failStart.calls = 0;
    failStart.atRecord = () => atRecord.push(err.join(''));
    failStart.containerFail = true;
    try {
      const code = await runCommand(args, { stdout: () => undefined, stderr: (t) => err.push(t) });
      return { code, err: err.join(''), atRecord, calls: failStart.calls, args, text, dir };
    } finally {
      failStart.atRecord = undefined;
      failStart.containerFail = false;
      vi.unstubAllEnvs();
    }
  }

  function inputIsServerMode(text: string, args: Partial<RunArgs>, host: string) {
    const parsed = parseScenario(text);
    expect(parsed.options.network).toBe('server');
    expect(parsed.options.serverHosts).toContain(host);
    const separate: string[] = [];
    warnNetwork({ network: args.network, serverContainer: args.serverContainer }, parsed, { stdout: () => undefined, stderr: (t) => separate.push(t) });
    expect(separate.join('')).toContain('Warning: server mode');
  }

  const missingConfigEnv = { TAGREEVE_SERVER_CONTAINER_CONFIG: '' };

  test('a bare site host with --server-container is refused with no warning', async () => {
    const text = `start: /\noptions:\n  network: server\n  serverHosts: [shop.example]\n${body}`;
    inputIsServerMode(text, { serverContainer: true }, 'shop.example');
    const r = await start(text, { serverContainer: true });
    expect(r.code).toBe(2);
    expect(r.calls).toBe(0);
    expect(r.err).not.toContain('Warning: server mode');
    expect(r.err).toContain('options.serverHosts lists the site host shop.example without a path.');
  });

  test('a missing container config is refused with no warning', async () => {
    const text = `start: /\n${HOSTED}${body}`;
    inputIsServerMode(text, { serverContainer: true }, 'sgtm.example.com');
    const r = await start(text, { serverContainer: true }, missingConfigEnv);
    expect(r.code).toBe(2);
    expect(r.calls).toBe(0);
    expect(r.err).not.toContain('Warning: server mode');
    expect(r.err).toContain('--server-container needs the container config');
  });

  test('a missing override file is refused with no warning', async () => {
    const text = `start: /\n${HOSTED}${body}`;
    const missing = join(await tempDir('pw-run-'), 'missing-override.json');
    inputIsServerMode(text, {}, 'sgtm.example.com');
    const r = await start(text, { gtmOverride: missing });
    expect(r.code).toBe(2);
    expect(r.calls).toBe(0);
    expect(r.err).not.toContain('Warning: server mode');
    expect(r.err).toContain(`Cannot read ${missing}`);
  });

  test('a missing baseline file is refused with no warning', async () => {
    const text = `start: /\n${HOSTED}${body}`;
    const missing = join(await tempDir('pw-run-'), 'missing-baseline.json');
    inputIsServerMode(text, {}, 'sgtm.example.com');
    const r = await start(text, { baseline: missing });
    expect(r.code).toBe(2);
    expect(r.calls).toBe(0);
    expect(r.err).not.toContain('Warning: server mode');
    expect(r.err).toContain(`Cannot read ${missing}`);
  });

  test('a refused test payment gate is refused with no warning', async () => {
    const text = `start: /\n${HOSTED}steps:\n  - payment: { provider: shopify-bogus, card: "1" }\nexpect:\n  must: []\n  mustNot: []\n`;
    inputIsServerMode(text, {}, 'sgtm.example.com');
    const r = await start(text, {});
    expect(r.code).toBe(2);
    expect(r.calls).toBe(0);
    expect(r.err).not.toContain('Warning: server mode');
    expect(r.err).toContain('The scenario has a payment step. Test payments need --allow-test-payment');
  });

  test('a variable cycle is refused with no warning', async () => {
    const text = `start: /{a}\nvars:\n  a: "{b}"\n  b: "{a}"\n${HOSTED}${body}`;
    inputIsServerMode(text, {}, 'sgtm.example.com');
    const r = await start(text, {});
    expect(r.code).toBe(2);
    expect(r.calls).toBe(0);
    expect(r.err).not.toContain('Warning: server mode');
    expect(r.err).toContain('Break the cycle.');
  });

  test('canaries with a click ID in the start URL are refused with no warning', async () => {
    const text = `start: /?gclid=1\n${HOSTED}  canaries: true\n${body}`;
    inputIsServerMode(text, {}, 'sgtm.example.com');
    expect(parseScenario(text).options.canaries).toBe(true);
    const r = await start(text, {});
    expect(r.code).toBe(2);
    expect(r.calls).toBe(0);
    expect(r.err).not.toContain('Warning: server mode');
    expect(r.err).toContain('options.canaries: the start URL already holds the gclid parameter.');
  });

  test('live mode with a missing baseline file is refused with no warning', async () => {
    const text = `start: /\n${body}`;
    const missing = join(await tempDir('pw-run-'), 'missing-baseline.json');
    const args = { network: 'live' as const };
    expect(args.network).toBe('live');
    const separate: string[] = [];
    warnNetwork(args, parseScenario(text), { stdout: () => undefined, stderr: (t) => separate.push(t) });
    expect(separate.join('')).toContain('Warning: live mode');
    const r = await start(text, { ...args, baseline: missing });
    expect(r.code).toBe(2);
    expect(r.calls).toBe(0);
    expect(r.err).not.toContain('Warning: live mode');
    expect(r.err).toContain(`Cannot read ${missing}`);
  });

  test.each([
    ['server mode', `start: /\n${HOSTED}${body}`, {}, {}, PLAIN],
    ['server mode with --server-container', `start: /\n${HOSTED}${body}`, { serverContainer: true }, { TAGREEVE_SERVER_CONTAINER_CONFIG: FAKE_CONFIG, TAGREEVE_TEST_SERVER_CONTAINER_CMD: undefined }, CONTAINER],
    ['live mode', `start: /\n${body}`, { netLog: true, network: 'live' as const }, {}, LIVE],
  ])('a started run prints the %s warning once, before the recording, and the container failure follows it', async (label, text, extra, env, line) => {
    const withDocker = label.includes('--server-container') ? { ...env, PATH: await fakeDockerPath('exit 0') } : env;
    const r = await start(text, extra as Partial<RunArgs>, withDocker as Record<string, string | undefined>);
    expect(r.calls).toBe(1);
    expect(r.atRecord).toHaveLength(1);
    expect(r.atRecord[0]!.split(line)).toHaveLength(2);
    expect(r.err.split(line)).toHaveLength(2);
    if (label.includes('--server-container')) expect(r.err).not.toContain(PLAIN);
    expect(r.err).toContain('Run failed: Server container: ');
    expect(r.err.indexOf(line)).toBeLessThan(r.err.indexOf('Run failed: Server container: '));
  });
});

vi.mock('./identity-out.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./identity-out.ts')>();
  return {
    ...actual,
    writeIdentityOut: async (...args: Parameters<typeof actual.writeIdentityOut>) => {
      if (failStart.writeFails) throw Object.assign(new Error(`ENOSPC: no space left, write ${args[0]}`), { code: 'ENOSPC' });
      return actual.writeIdentityOut(...args);
    },
  };
});

describe('a write that fails after a finished run', () => {
  async function lateFailure(json: boolean) {
    const dir = await tempDir('pw-run-');
    const scenario = join(dir, 's.yaml');
    await writeFile(scenario, 'start: /\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n');
    const out: string[] = [];
    const err: string[] = [];
    const order: string[] = [];
    failStart.finished = true;
    failStart.writeFails = true;
    try {
      const code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: join(dir, 'out'), json, identityOut: join(dir, 'id.json') } as unknown as RunArgs, { stdout: (t) => { out.push(t); order.push('stdout'); }, stderr: (t) => { err.push(t); order.push('stderr'); } });
      return { code, out: out.join(''), err: err.join(''), dir, order };
    } finally {
      failStart.finished = false;
      failStart.writeFails = false;
    }
  }

  test('I170-5: the text summary with its record path is printed, then the stderr line with the code only, and exit is 2', async () => {
    const r = await lateFailure(false);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/Record: .*\.jsonl/);
    expect(r.out).not.toContain('Identity file:');
    expect(r.out.endsWith('\n')).toBe(true);
    expect(r.order).toEqual(['stdout', 'stderr']);
    expect(r.err).toContain('Cannot write the identity file ');
    expect(r.err).toContain(': ENOSPC.');
    expect(r.err).not.toContain('no space left');
  });

  test('I170-5: with --baseline, a record that cannot be read again keeps the text summary and the code-only line, and exit is 2', async () => {
    const dir = await tempDir('pw-run-');
    const scenario = join(dir, 's.yaml');
    await writeFile(scenario, 'start: /\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n');
    const out: string[] = [];
    const err: string[] = [];
    const baselinePath = join(dir, 'base.json');
    const { createIdentity, newId, RunWriter, readRun } = await import('@tagreeve/core');
    const { buildBaseline } = await import('./baseline.ts');
    const first = await RunWriter.create(join(dir, 'seed'), { type: 'run', id: newId('run'), scenario: 's.yaml', site: 'http://127.0.0.1:9', startedAt: 1_700_000_000_000, pingwrightVersion: '0', browser: { name: 'chromium', version: '0' }, networkMode: 'stub', gtmOverride: null, containerVersions: {}, identity: createIdentity(3) } as unknown as import('@tagreeve/core').Run);
    await first.close();
    await writeFile(baselinePath, JSON.stringify(buildBaseline(await readRun(first.path), false)));
    failStart.finished = true;
    failStart.unreadable = baselinePath;
    try {
      const code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: join(dir, 'out'), identityOut: join(dir, 'id.json'), baseline: baselinePath } as unknown as RunArgs, { stdout: (t) => out.push(t), stderr: (t) => err.push(t) });
      expect(code).toBe(2);
    } finally {
      failStart.finished = false;
      failStart.unreadable = undefined;
    }
    expect(out.join('')).toMatch(/Record: .*\.jsonl\n$/);
    expect(err.join('')).toMatch(/^Cannot write the identity file .*: (unknown error|[A-Z]+)\.\n$/);
    expect(err.join('')).not.toContain('not a record');
  });

  test('I170-5: --json prints nothing on stdout, as main does, and exit is 2', async () => {
    const r = await lateFailure(true);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toContain(': ENOSPC.');
  });
});

const probeFault = vi.hoisted(() => ({ code: undefined as string | undefined }));

// Root can write into a read-only folder, so the refusal is injected where the probe creates its file.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    open: (async (...args: Parameters<typeof actual.open>) => {
      if (probeFault.code && String(args[0]).includes('.identity-out-')) throw Object.assign(new Error(`${probeFault.code}: cannot open ${String(args[0])}`), { code: probeFault.code });
      return actual.open(...args);
    }) as typeof actual.open,
  };
});

test('I170-4: a folder that takes no new file exits 2 before the recorder starts, names the code only and leaves no file', async () => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yaml');
  await writeFile(scenario, 'start: /\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n');
  const folder = join(dir, 'dest');
  await mkdir(folder);
  const calls = failStart.calls;
  const err: string[] = [];
  probeFault.code = 'EACCES';
  try {
    const code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: join(dir, 'out'), identityOut: join(folder, 'id.json') } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
    expect(code).toBe(2);
    expect(err.join('')).toContain('cannot take a new file: EACCES.');
    expect(err.join('')).not.toContain('cannot open');
  } finally {
    probeFault.code = undefined;
  }
  expect(failStart.calls).toBe(calls);
  expect(await readdir(folder)).toEqual([]);
  expect(await readdir(dir)).not.toContain('out');
});

test('I160-4: --identity-out with a missing folder, a folder, a link or an empty path exits 2 before the recorder starts', async () => {
  const dir = await tempDir('pw-run-');
  const scenario = join(dir, 's.yaml');
  await writeFile(scenario, 'start: /\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n');
  await writeFile(join(dir, 'real.json'), 'keep');
  await symlink(join(dir, 'real.json'), join(dir, 'link.json'));
  const calls = failStart.calls;
  for (const identityOut of [join(dir, 'nope', 'f.json'), dir, join(dir, 'link.json'), '']) {
    const err: string[] = [];
    const code = await runCommand({ scenario, site: 'http://127.0.0.1:9', vars: {}, out: join(dir, 'out'), identityOut } as unknown as RunArgs, { stdout: () => undefined, stderr: (t) => err.push(t) });
    expect(code, identityOut).toBe(2);
    expect(err.join('')).toContain('--identity-out');
  }
  expect(failStart.calls).toBe(calls);
  expect(await readdir(dir)).not.toContain('out');
  expect(await readFile(join(dir, 'real.json'), 'utf8')).toBe('keep');
});
