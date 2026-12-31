import { createHash } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newId, RunWriter, type Run } from '@tagreeve/core';
import { readRun } from '@tagreeve/core';
import { createFakeDocker } from '../../recorder/src/server-container/fake-docker.test-helper.ts';
import { describe, expect, test, vi } from 'vitest';
import { UsageError, type SuiteArgs } from './args.ts';
import { main } from './main.ts';
import { executeRun, labelRecord, warnNetwork, type RunOutcome, type RunSpec } from './run.ts';
import { parseScenario } from '@tagreeve/expect';
import { buildBaseline, compareBaseline, readBaseline } from './baseline.ts';
import { cellText, formatSuiteTable, suiteCommand, suiteExitCode, type SuiteManifest } from './suite.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();

const VALID = 'start: /\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';
const HANDOFF = 'start: /\nsteps:\n  - handoff: Pay with the test card\nexpect:\n  must: []\n  mustNot: []\n';
const FAKE_AUTH = 'pw-fake-auth-value-0001';

async function workDir(files: Record<string, string>): Promise<{ dir: string; out: string }> {
  const root = await tempDir('pw-suite-');
  const dir = join(root, 'scenarios');
  await mkdir(dir);
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return { dir, out: join(root, 'runs') };
}

function args(dir: string, out: string, extra: Partial<SuiteArgs> = {}): SuiteArgs {
  return {
    command: 'suite',
    dir,
    site: 'https://shop.example.com/some/path?token=abc',
    variants: [{ name: 'published' }],
    network: undefined,
    out,
    seed: undefined,
    withHandoff: false,
    withTestPayment: false,
    autoconsentRules: [],
    trackerList: undefined,
    vars: {},
    json: false,
    ...extra,
  };
}

function capture() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { io: { stdout: (t: string) => void stdout.push(t), stderr: (t: string) => void stderr.push(t) }, out: () => stdout.join(''), err: () => stderr.join('') };
}

async function usageMessage(run: Promise<number>): Promise<string> {
  const error = await run.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(UsageError);
  expect((error as UsageError).command).toBe('suite');
  return (error as UsageError).message;
}

const pass: RunOutcome = { code: 0, summary: { ok: true, pass: true } as RunOutcome['summary'] };

function failing(rules: number, check?: string, severity: 'fail' | 'warn' = 'fail'): RunOutcome {
  const results = [
    ...Array.from({ length: rules }, (_, i) => ({ expectation: `mustNot: {"vendor":"meta","n":${i}}`, pass: false, severity, message: 'pw-fixture@example.com', evidence: [] })),
    ...(check ? [{ expectation: `builtin: ${check}`, pass: false, severity, message: undefined, evidence: [] }] : []),
    { expectation: 'must: {"vendor":"ga4"}', pass: true, severity: 'fail', message: undefined, evidence: [] },
  ];
  return { code: severity === 'fail' ? 1 : 0, summary: { ok: severity === 'warn', pass: false, results } as unknown as RunOutcome['summary'] };
}

function recorder(outcomes: (spec: RunSpec) => RunOutcome | Promise<RunOutcome> = () => pass) {
  const specs: RunSpec[] = [];
  return {
    specs,
    run: async (spec: RunSpec) => {
      specs.push(spec);
      return outcomes(spec);
    },
  };
}

async function override(dir: string): Promise<string> {
  const path = join(dir, '..', 'secret-place-override.json');
  await writeFile(path, JSON.stringify({ container: 'GTM-PWTEST1', gtmAuth: FAKE_AUTH, gtmPreview: 'env-99' }));
  return path;
}

test('non-YAML files are ignored and subdirectories are not scanned', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yaml': VALID, 'notes.md': '# x', 'c.json': '{}' });
  await mkdir(join(dir, 'nested'));
  await writeFile(join(dir, 'nested', 'd.yml'), VALID);
  const fake = recorder();
  expect(await suiteCommand(args(dir, out), capture().io, fake)).toBe(0);
  expect(fake.specs.map((s) => s.scenarioName)).toEqual(['a', 'b']);
});

test('a server subfolder is skipped, even with scenarios that would fail to parse', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  await mkdir(join(dir, 'server'));
  await writeFile(join(dir, 'server', 's.yml'), VALID);
  await writeFile(join(dir, 'server', 'broken.yml'), 'not: [a scenario');
  const fake = recorder();
  expect(await suiteCommand(args(dir, out), capture().io, fake)).toBe(0);
  expect(fake.specs.map((s) => s.scenarioName)).toEqual(['a']);
});

test('one invalid scenario exits 2 before any run and lists every problem', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'bad.yml': 'steps: nope\n', 'worse.yaml': 'start: 3\nbogus: 1\n' });
  const fake = recorder();
  const c = capture();
  expect(await suiteCommand(args(dir, out), c.io, fake)).toBe(2);
  expect(fake.specs).toEqual([]);
  expect(c.err()).toContain('bad.yml is not a valid scenario');
  expect(c.err()).toContain('worse.yaml is not a valid scenario');
  await expect(readdir(out)).rejects.toThrow();
});

test('two files with the same scenario name exit 2', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'a.yaml': VALID });
  const c = capture();
  expect(await suiteCommand(args(dir, out), c.io, recorder())).toBe(2);
  expect(c.err()).toContain('another file has the scenario name "a"');
});

test('an empty directory and a missing override file exit 2 without naming the file', async () => {
  const empty = await workDir({ 'notes.md': 'x' });
  expect(await suiteCommand(args(empty.dir, empty.out), capture().io, recorder())).toBe(2);
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const secretPath = join(dir, 'missing-override.json');
  const c = capture();
  const variants = [{ name: 'published' }, { name: 'workspace', file: secretPath }];
  expect(await suiteCommand(args(dir, out, { variants }), c.io, recorder())).toBe(2);
  expect(c.err()).toContain('variant "workspace"');
  expect(c.err()).not.toContain(secretPath);
});

test('exit code order: a run that did not finish, then a failure, then pass', () => {
  const code = (...exitCodes: (0 | 1 | 2)[]) => suiteExitCode(exitCodes.map((exitCode) => ({ exitCode })));
  expect(code(0, 1, 2)).toBe(2);
  expect(code(0, 1)).toBe(1);
  expect(code(0, 0)).toBe(0);
  expect(code()).toBe(0);
});

test('a failing and an erroring run set the exit code and do not stop the suite', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID, 'c.yml': VALID });
  const fail = failing(2, 'deniedIdentifiers');
  const fake = recorder((s) => (s.scenarioName === 'a' ? fail : s.scenarioName === 'b' ? { code: 2, error: 'Run failed: banner not shown\n' } : pass));
  const c = capture();
  expect(await suiteCommand(args(dir, out), c.io, fake)).toBe(2);
  expect(fake.specs).toHaveLength(3);
  expect(c.out()).toMatch(/a\s+FAIL/);
  expect(c.out()).toMatch(/b\s+ERROR/);
  expect(c.out()).toContain('b published: run did not finish (exit 2), details in the stderr above');
  expect(c.out()).not.toContain('banner not shown');
  const failOnly = recorder((s) => (s.scenarioName === 'a' ? fail : pass));
  expect(await suiteCommand(args(dir, out), capture().io, failOnly)).toBe(1);
});

test('a warning result is WARN with exit 0', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const c = capture();
  const warn = failing(1, undefined, 'warn');
  expect(await suiteCommand(args(dir, out), c.io, recorder(() => warn))).toBe(0);
  expect(c.out()).toMatch(/a\s+WARN/);
});

test('handoff scenarios are skipped without --with-handoff, and run last with it', async () => {
  const { dir, out } = await workDir({ 'a-pay.yml': HANDOFF, 'b.yml': VALID });
  const variants = [{ name: 'published' }, { name: 'ws', file: await override(dir) }];
  const skipped = recorder();
  const c = capture();
  expect(await suiteCommand(args(dir, out, { variants }), c.io, skipped)).toBe(0);
  expect(skipped.specs.map((s) => s.scenarioName)).toEqual(['b', 'b']);
  expect(c.out()).toMatch(/a-pay\s+SKIPPED\s+SKIPPED/);

  const withHandoff = recorder();
  await suiteCommand(args(dir, out, { withHandoff: true }), capture().io, withHandoff);
  expect(withHandoff.specs.map((s) => s.scenarioName)).toEqual(['b', 'a-pay']);
});

test('--viewport reaches every run, and no flag passes undefined', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const variants = [{ name: 'published' }, { name: 'ws', file: await override(dir) }];
  const viewport = { width: 390, height: 844 };
  const withFlag = recorder();
  await suiteCommand(args(dir, out, { variants, viewport }), capture().io, withFlag);
  expect(withFlag.specs.map((s) => s.viewport)).toEqual([viewport, viewport, viewport, viewport]);
  const without = recorder();
  await suiteCommand(args(dir, out), capture().io, without);
  expect(without.specs.map((s) => s.viewport)).toEqual([undefined, undefined]);
});

test('a skipped handoff scenario between two others gets exactly one table row', async () => {
  const { dir, out } = await workDir({ 'accept.yml': VALID, 'checkout.yml': HANDOFF, 'reject.yml': VALID });
  const variants = [{ name: 'published' }, { name: 'ws', file: await override(dir) }];
  for (const withVariants of [[{ name: 'published' }], variants]) {
    const c = capture();
    await suiteCommand(args(dir, out, { variants: withVariants }), c.io, recorder());
    const rows = c.out().split('\n').filter((l) => /^(accept|checkout|reject)\s/.test(l));
    expect(rows.map((l) => l.split(/\s+/)[0])).toEqual(['accept', 'checkout', 'reject']);
    expect(rows[1]).toMatch(/^checkout\s+SKIPPED/);
  }
});

test('every variant of a scenario gets the same seed', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const variants = [{ name: 'published' }, { name: 'ws', file: await override(dir) }];
  const fake = recorder();
  await suiteCommand(args(dir, out, { variants }), capture().io, fake);
  const seeds = (name: string) => fake.specs.filter((s) => s.scenarioName === name).map((s) => s.seed);
  expect(seeds('a')[0]).toBeTypeOf('number');
  expect(seeds('a')[0]).toBe(seeds('a')[1]);
  expect(seeds('b')[0]).toBe(seeds('b')[1]);
  const fixed = recorder();
  await suiteCommand(args(dir, out, { seed: 7 }), capture().io, fixed);
  expect(fixed.specs.map((s) => s.seed)).toEqual([7, 7]);
});

test('the manifest holds no path, query, override file path or auth value', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const file = await override(dir);
  const c = capture();
  const variants = [{ name: 'published' }, { name: 'ws', file }];
  await suiteCommand(args(dir, out, { variants, json: true }), c.io, recorder());
  const [suiteDir] = await readdir(out);
  const text = await readFile(join(out, suiteDir!, 'suite.json'), 'utf8');
  const manifest = JSON.parse(text) as SuiteManifest;
  expect(manifest).toMatchObject({ suiteSchemaVersion: 3, site: 'https://shop.example.com', stores: [], variants: ['published', 'ws'], exitCode: 0 });
  expect(manifest.cells).toHaveLength(2);
  expect(manifest.cells[0]).toMatchObject({ scenario: 'a', variant: 'published', labels: {}, status: 'pass', exitCode: 0 });
  for (const forbidden of [file, 'secret-place', FAKE_AUTH, '/some/path', 'token=abc']) {
    expect(text).not.toContain(forbidden);
    expect(c.out()).not.toContain(forbidden);
    expect(c.err()).not.toContain(forbidden);
  }
  expect(JSON.parse(c.out())).toEqual(manifest);
});

test('an error carrying a fake email, its hash and a cookie value stays out of the manifest and the table', async () => {
  const email = 'pw-fixture@example.com';
  const hash = createHash('sha256').update(email).digest('hex');
  const cookie = 'session-fake-cookie-value';
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const fake = recorder(() => ({ code: 2, error: `Run failed: cannot fill ${email} ${hash} ${cookie}\n` }));
  const c = capture();
  expect(await suiteCommand(args(dir, out, { json: true }), c.io, fake)).toBe(2);
  const [suiteDir] = await readdir(out);
  const text = await readFile(join(out, suiteDir!, 'suite.json'), 'utf8');
  for (const secret of [email, hash, cookie]) {
    expect(text).not.toContain(secret);
    expect(c.out()).not.toContain(secret);
  }
  const table = capture();
  await suiteCommand(args(dir, out), table.io, fake);
  expect(table.out()).toContain('a published: run did not finish (exit 2)');
  for (const secret of [email, hash, cookie, 'cannot fill']) expect(table.out()).not.toContain(secret);
});

test('an unfinished run with a record path points to the record and prints no error text', async () => {
  const email = 'pw-fixture@example.com';
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const fake = recorder(async (spec) => {
    const path = join(spec.out, 'a.published.jsonl');
    const run = { type: 'run', id: 'run_0123456789ABCDEFGHJKMNPQRS', scenario: 'a', site: 'http://localhost:1234', startedAt: 1_800_000_000_000 };
    await writeFile(path, `${JSON.stringify(run)}\n`);
    return { code: 2, path, error: `Run failed: cannot fill ${email}\n` };
  });
  const c = capture();
  expect(await suiteCommand(args(dir, out), c.io, fake)).toBe(2);
  const [suiteDir] = await readdir(out);
  const errors = c.out().split('\nErrors\n')[1]!.split('\n')[0];
  expect(errors).toBe(`  a published: run did not finish (exit 2), details in ${join(out, suiteDir!, 'a.published.jsonl')}`);
  expect(c.out()).not.toContain('the stderr above');
  for (const secret of [email, 'cannot fill']) expect(c.out()).not.toContain(secret);
});

test('the manifest stores only the origin of --site', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const c = capture();
  await suiteCommand(args(dir, out, { site: 'https://shop.example.com:8443/cart?token=abc#frag', json: true }), c.io, recorder());
  const [suiteDir] = await readdir(out);
  const text = await readFile(join(out, suiteDir!, 'suite.json'), 'utf8');
  expect(JSON.parse(text).site).toBe('https://shop.example.com:8443');
  for (const part of ['/cart', 'token', 'abc', 'frag']) expect(text).not.toContain(part);
});

test('the table shows one diff column per extra variant and the record paths', () => {
  const cell = (scenario: string, variant: string, status: SuiteManifest['cells'][number]['status']) => ({
    scenario,
    variant,
    labels: {},
    status,
    exitCode: 0 as const,
    ...(status === 'skipped' ? {} : { record: `${scenario}.${variant}.jsonl` }),
  });
  const manifest: SuiteManifest = {
    suiteSchemaVersion: 1,
    id: 'suite_X',
    startedAt: 0,
    site: 'https://shop.example.com',
    stores: [],
    variants: ['published', 'workspace'],
    cells: [
      cell('checkout', 'published', 'pass'),
      cell('checkout', 'workspace', 'fail'),
      cell('consent', 'published', 'pass'),
      cell('consent', 'workspace', 'pass'),
      cell('pay', 'published', 'skipped'),
      cell('pay', 'workspace', 'skipped'),
    ],
    diffs: [
      { scenario: 'checkout', from: 'published', to: 'workspace', added: 1, removed: 0, changed: 1, flagsChanged: 0 },
      { scenario: 'consent', from: 'published', to: 'workspace', added: 0, removed: 0, changed: 0, flagsChanged: 0 },
    ],
    exitCode: 1,
  };
  const lines = formatSuiteTable(manifest, 'runs/suite_X').split('\n');
  expect(lines[0]).toMatch(/^scenario\s+published\s+workspace\s+diff \(published -> workspace\)$/);
  expect(lines[1]).toMatch(/^checkout\s+PASS\s+FAIL\s+\+1 added, 1 changed$/);
  expect(lines[2]).toMatch(/^consent\s+PASS\s+PASS\s+no change$/);
  expect(lines[3]).toMatch(/^pay\s+SKIPPED\s+SKIPPED$/);
  expect(lines).toContain('  checkout workspace: runs/suite_X/checkout.workspace.jsonl');
  expect(lines.join('\n')).not.toContain('pay published:');
});

test('--var applies to scenarios that declare it and is refused when none does', async () => {
  const declared = 'start: /\nvars:\n  product: tee\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';
  const { dir, out } = await workDir({ 'a.yml': declared, 'b.yml': VALID });
  const fake = recorder();
  expect(await suiteCommand(args(dir, out, { vars: { product: 'mug' } }), capture().io, fake)).toBe(0);
  expect(fake.specs.map((s) => s.parsed.vars)).toEqual([{ product: 'mug' }, {}]);
  const c = capture();
  expect(await suiteCommand(args(dir, out, { vars: { nope: '1' } }), c.io, recorder())).toBe(2);
  expect(c.err()).toContain('--var nope not declared');
});

test('a failing cell names the failed rule count and built-in checks, and no message or rule text', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID, 'c.yml': VALID });
  const c = capture();
  const fake = recorder((s) => (s.scenarioName === 'a' ? failing(5, 'deniedIdentifiers') : s.scenarioName === 'b' ? failing(1, undefined, 'warn') : pass));
  await suiteCommand(args(dir, out), c.io, fake);
  expect(c.out()).toMatch(/a\s+FAIL: 5 rules, deniedIdentifiers\n/);
  expect(c.out()).toMatch(/b\s+WARN: 1 rule\n/);
  expect(c.out()).toMatch(/c\s+PASS\n/);
  expect(c.out()).not.toContain('pw-fixture@example.com');
  expect(c.out()).not.toContain('"vendor"');
});

test('cell text: a check-only failure, a warn with a check, an unfinished run and a cell from an older manifest', () => {
  expect(cellText({ status: 'fail', exitCode: 1, failed: { rules: 0, checks: ['sandboxPageUrl'] } })).toBe('FAIL: sandboxPageUrl');
  expect(cellText({ status: 'warn', exitCode: 0, failed: { rules: 2, checks: ['unloadGap'] } })).toBe('WARN: 2 rules, unloadGap');
  expect(cellText({ status: 'error', exitCode: 2 })).toBe('ERROR (exit 2)');
  expect(cellText({ status: 'error', exitCode: 1, error: { reason: 'hitWaitTimeout', step: 'wait-2' } })).toBe('ERROR (exit 1, hitWaitTimeout at wait-2)');
  expect(cellText({ status: 'fail', exitCode: 1 })).toBe('FAIL');
  expect(cellText({ status: 'pass', exitCode: 0 })).toBe('PASS');
});

test('J160: an error cell carries the failure in suite.json and --json, and the text names the reason and step', async () => {
  const wait = { vendor: ['ga4'], event: ['purchase'], timeoutMs: 1000 };
  const timedOut: RunOutcome = { code: 1, error: 'Run failed: step "wait-2": no hit\n', failure: { reason: 'hitWaitTimeout', step: 'wait-2', wait } };
  const noStep: RunOutcome = { code: 2, error: 'Run failed: Server container: x\n', failure: { reason: 'serverContainer' } };
  const early: RunOutcome = { code: 2, error: 'start: variable x\n' };
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID, 'c.yml': VALID });
  const c = capture();
  const code = await suiteCommand(args(dir, out, { json: true }), c.io, recorder((s) => (s.scenarioName === 'a' ? timedOut : s.scenarioName === 'b' ? noStep : early)));
  expect(code).toBe(2);
  const manifest = JSON.parse(c.out()) as SuiteManifest;
  expect(manifest.cells.map((x) => x.error)).toEqual([{ reason: 'hitWaitTimeout', step: 'wait-2', wait }, { reason: 'serverContainer' }, undefined]);
  expect(JSON.parse(await readFile(join(out, manifest.id, 'suite.json'), 'utf8')).cells[0].error).toEqual(manifest.cells[0]!.error);
  const text = capture();
  await suiteCommand(args(dir, out), text.io, recorder((s) => (s.scenarioName === 'a' ? timedOut : s.scenarioName === 'b' ? noStep : early)));
  expect(text.out()).toMatch(/a\s+ERROR \(exit 1, hitWaitTimeout at wait-2\)\n/);
  expect(text.out()).toMatch(/b\s+ERROR \(exit 2, serverContainer\)\n/);
  expect(text.out()).toMatch(/c\s+ERROR \(exit 2\)\n/);
});

test('J160: a cell error is scrubbed of the GTM auth of every variant, including a variant with no override', async () => {
  const leaking: RunOutcome = { code: 1, error: 'x', failure: { reason: 'hitWaitTimeout', step: 'wait-1', wait: { vendor: ['ga4'], host: [`${FAKE_AUTH}.example`], timeoutMs: 1000 } } };
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const variants = [{ name: 'published' }, { name: 'ws', file: await override(dir) }];
  const c = capture();
  await suiteCommand(args(dir, out, { variants, json: true }), c.io, recorder(() => leaking));
  const manifest = JSON.parse(c.out()) as SuiteManifest;
  expect(manifest.cells).toHaveLength(2);
  const onDisk = await readFile(join(out, manifest.id, 'suite.json'), 'utf8');
  for (const text of [c.out(), onDisk]) expect(text).not.toContain(FAKE_AUTH);
  for (const cell of manifest.cells) expect(cell.error).toMatchObject({ reason: 'hitWaitTimeout', step: 'wait-1', wait: { vendor: ['ga4'], timeoutMs: 1000 } });
});

const DECLARED = 'start: /\nvars:\n  product: tee\n  size: m\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';
const PAYMENT = 'start: /\nsteps:\n  - payment: { provider: fixture, card: "4242424242424242" }\nexpect:\n  must: []\n  mustNot: []\n';

async function storesFile(dir: string, stores: unknown[]): Promise<string> {
  const path = join(dir, '..', 'stores.json');
  await writeFile(path, JSON.stringify({ storesSchemaVersion: 1, stores }));
  return path;
}

async function manifestOf(out: string): Promise<SuiteManifest> {
  const [suiteDir] = await readdir(out);
  return JSON.parse(await readFile(join(out, suiteDir!, 'suite.json'), 'utf8')) as SuiteManifest;
}

test('--stores runs every scenario against every store with a store label and file stem', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const stores = await storesFile(dir, [
    { name: 'se', site: 'https://shop.example.se/path?token=abc', country: 'SE' },
    { name: 'de', site: 'https://shop.example.de' },
  ]);
  const fake = recorder();
  const c = capture();
  const variants = [{ name: 'published' }, { name: 'ws' }];
  expect(await suiteCommand(args(dir, out, { site: undefined, stores, variants }), c.io, fake)).toBe(0);
  expect(fake.specs.map((s) => s.store)).toEqual(['se', 'se', 'de', 'de', 'se', 'se', 'de', 'de']);
  expect(fake.specs.map((s) => [s.scenarioName, s.site, s.variant])).toEqual([
    ['a', 'https://shop.example.se/path?token=abc', { name: 'published', fileStem: 'a.se' }],
    ['a', 'https://shop.example.se/path?token=abc', { name: 'ws', fileStem: 'a.se' }],
    ['a', 'https://shop.example.de', { name: 'published', fileStem: 'a.de' }],
    ['a', 'https://shop.example.de', { name: 'ws', fileStem: 'a.de' }],
    ['b', 'https://shop.example.se/path?token=abc', { name: 'published', fileStem: 'b.se' }],
    ['b', 'https://shop.example.se/path?token=abc', { name: 'ws', fileStem: 'b.se' }],
    ['b', 'https://shop.example.de', { name: 'published', fileStem: 'b.de' }],
    ['b', 'https://shop.example.de', { name: 'ws', fileStem: 'b.de' }],
  ]);
  expect(new Set(fake.specs.filter((s) => s.scenarioName === 'a').map((s) => s.seed)).size).toBe(1);
  const manifest = await manifestOf(out);
  expect(manifest.suiteSchemaVersion).toBe(3);
  expect(manifest.site).toBe('https://shop.example.se');
  expect(manifest.stores).toEqual([
    { name: 'se', site: 'https://shop.example.se' },
    { name: 'de', site: 'https://shop.example.de' },
  ]);
  expect(manifest.cells).toHaveLength(8);
  expect(manifest.cells.slice(0, 4).map((x) => [x.scenario, x.labels, x.variant])).toEqual([
    ['a', { store: 'se' }, 'published'],
    ['a', { store: 'se' }, 'ws'],
    ['a', { store: 'de' }, 'published'],
    ['a', { store: 'de' }, 'ws'],
  ]);
  expect(JSON.stringify(manifest)).not.toContain('token=abc');
  expect(JSON.stringify(manifest)).not.toContain('/path');
  expect(c.out()).toMatch(/^scenario\s+store\s+published\s+ws\s+diff \(published -> ws\)$/m);
  expect(c.out()).toMatch(/^a\s+se\s+PASS\s+PASS\s+/m);
  expect(c.out()).toMatch(/^a\s+de\s+PASS\s+PASS\s+/m);
});

test('without --stores the cells have no labels and the manifest has no stores', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  await suiteCommand(args(dir, out), capture().io, recorder());
  const manifest = await manifestOf(out);
  expect(manifest.stores).toEqual([]);
  expect(manifest.cells[0]!.labels).toEqual({});
  expect(manifest.diffs.every((d) => d.store === undefined)).toBe(true);
});

test('diffs compare variants within one store', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const stores = await storesFile(dir, [
    { name: 'se', site: 'https://shop.example.se' },
    { name: 'de', site: 'https://shop.example.de' },
  ]);
  const fake = {
    run: async (spec: RunSpec): Promise<RunOutcome> => {
      const run = { type: 'run', id: newId('run'), scenario: 'a', variant: spec.variant!.name, site: spec.site, startedAt: 0, networkMode: 'stub' } as unknown as Run;
      const writer = await RunWriter.create(spec.out, run);
      await writer.close();
      const path = join(spec.out, `${spec.variant!.fileStem}.${spec.variant!.name}.jsonl`);
      await rename(writer.path, path);
      return { code: 0, path, summary: { ok: true, pass: true } as RunOutcome['summary'] };
    },
  };
  const variants = [{ name: 'published' }, { name: 'ws' }];
  await suiteCommand(args(dir, out, { site: undefined, stores, variants }), capture().io, fake);
  const manifest = await manifestOf(out);
  expect(manifest.diffs.map((d) => [d.scenario, d.store, d.from, d.to])).toEqual([
    ['a', 'se', 'published', 'ws'],
    ['a', 'de', 'published', 'ws'],
  ]);
});

test('var precedence is the scenario, then the store, then --var', async () => {
  const { dir, out } = await workDir({ 'a.yml': DECLARED });
  const stores = await storesFile(dir, [
    { name: 'one', site: 'https://one.example.com', vars: { product: 'pw-store-var-0001', size: 'l' } },
    { name: 'two', site: 'https://two.example.com' },
  ]);
  const fake = recorder();
  await suiteCommand(args(dir, out, { site: undefined, stores, vars: { size: 'pw-cli-var-0001' } }), capture().io, fake);
  expect(fake.specs.map((s) => s.parsed.vars)).toEqual([
    { product: 'pw-store-var-0001', size: 'pw-cli-var-0001' },
    { product: 'tee', size: 'pw-cli-var-0001' },
  ]);
  const files = await readdir(join(out, (await readdir(out))[0]!));
  const manifestText = await readFile(join(out, (await readdir(out))[0]!, 'suite.json'), 'utf8');
  expect(files).toContain('suite.json');
  expect(manifestText).not.toContain('pw-store-var-0001');
  expect(manifestText).not.toContain('pw-cli-var-0001');
});

test('a store var that no scenario declares exits 2 and names the store and var, not the value', async () => {
  const { dir, out } = await workDir({ 'a.yml': DECLARED });
  const stores = await storesFile(dir, [{ name: 'one', site: 'https://one.example.com', vars: { nope: 'pw-secret-value' } }]);
  const fake = recorder();
  const c = capture();
  expect(await suiteCommand(args(dir, out, { site: undefined, stores }), c.io, fake)).toBe(2);
  expect(c.err()).toContain('Store "one": var nope');
  expect(c.err()).not.toContain('pw-secret-value');
  expect(fake.specs).toEqual([]);
});

test('a bad stores file exits 2 before any run', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const stores = await storesFile(dir, [{ name: 'Bad', site: 'https://x.test' }]);
  const fake = recorder();
  const c = capture();
  expect(await suiteCommand(args(dir, out, { site: undefined, stores }), c.io, fake)).toBe(2);
  expect(c.err()).toContain('store 0 needs a name');
  expect(fake.specs).toEqual([]);
});

test('store country sets identity.country, and a scenario with another country gets a warning', async () => {
  const withCountry = 'start: /\nidentity:\n  country: DE\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';
  const { dir, out } = await workDir({ 'a.yml': withCountry, 'b.yml': VALID });
  const stores = await storesFile(dir, [{ name: 'se', site: 'https://shop.example.se', country: 'SE' }]);
  const fake = recorder();
  const c = capture();
  await suiteCommand(args(dir, out, { site: undefined, stores }), c.io, fake);
  expect(fake.specs.map((s) => s.parsed.identity.country)).toEqual(['SE', 'SE']);
  expect(c.err()).toContain('Warning: a: identity.country differs from the country of store "se"');
  expect(c.err()).not.toContain('Warning: b:');
});

test('store autoconsent rules are added to the --autoconsent-rules of that store only', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const stores = await storesFile(dir, [
    { name: 'one', site: 'https://one.example.com', autoconsentRules: 'rules.json' },
    { name: 'two', site: 'https://two.example.com' },
  ]);
  await writeFile(join(dir, '..', 'rules.json'), '{}');
  const fake = recorder();
  await suiteCommand(args(dir, out, { site: undefined, stores, autoconsentRules: ['global.json'] }), capture().io, fake);
  expect(fake.specs.map((s) => s.autoconsentRules)).toEqual([['global.json', join(dir, '..', 'rules.json')], ['global.json']]);
});

test('a payment scenario runs only for the store whose host equals --allow-test-payment', async () => {
  const { dir, out } = await workDir({ 'pay.yml': PAYMENT });
  const stores = await storesFile(dir, [
    { name: 'local', site: 'http://localhost:4000' },
    { name: 'other', site: 'http://127.0.0.1:4000' },
  ]);
  const xdg = join(dir, '..', 'xdg');
  const hosts = join(xdg, 'tagreeve', 'test-payment-hosts.json');
  await mkdir(join(hosts, '..'), { recursive: true });
  await writeFile(hosts, JSON.stringify(['localhost']));
  await chmod(hosts, 0o600);
  const saved = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = xdg;
  try {
    const fake = recorder();
    const code = await suiteCommand(args(dir, out, { site: undefined, stores, withTestPayment: true, allowTestPayment: 'localhost' }), capture().io, fake);
    expect(code).toBe(0);
    expect(fake.specs.map((s) => s.site)).toEqual(['http://localhost:4000']);
    const manifest = await manifestOf(out);
    expect(manifest.cells.map((x) => [x.labels.store, x.status])).toEqual([
      ['local', 'pass'],
      ['other', 'skipped'],
    ]);
  } finally {
    if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = saved;
  }
});

async function allowHost(dir: string, host: string): Promise<() => void> {
  const xdg = join(dir, '..', 'xdg');
  const hosts = join(xdg, 'tagreeve', 'test-payment-hosts.json');
  await mkdir(join(hosts, '..'), { recursive: true });
  await writeFile(hosts, JSON.stringify([host]));
  await chmod(hosts, 0o600);
  const saved = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = xdg;
  return () => {
    if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = saved;
  };
}

test('--allow-test-payment that matches no store with --stores, --with-test-payment and a payment scenario exits 2 naming the flag', async () => {
  const { dir, out } = await workDir({ 'pay.yml': PAYMENT });
  const stores = await storesFile(dir, [
    { name: 'local', site: 'http://localhost:4000' },
    { name: 'other', site: 'http://127.0.0.1:4000' },
  ]);
  const restore = await allowHost(dir, 'localhots');
  try {
    const fake = recorder();
    const c = capture();
    const message = await usageMessage(suiteCommand(args(dir, out, { site: undefined, stores, withTestPayment: true, allowTestPayment: 'localhots' }), c.io, fake));
    expect(message).toContain('--allow-test-payment localhots');
    expect(message).not.toContain('4000');
    expect(fake.specs).toEqual([]);
  } finally {
    restore();
  }
});

test('--allow-test-payment that matches no store is fine without a payment scenario or without --with-test-payment', async () => {
  const noPayment = await workDir({ 'a.yml': VALID });
  const stores = await storesFile(noPayment.dir, [{ name: 'local', site: 'http://localhost:4000' }]);
  expect(await suiteCommand(args(noPayment.dir, noPayment.out, { site: undefined, stores, withTestPayment: true, allowTestPayment: 'localhots' }), capture().io, recorder())).toBe(0);
  const pay = await workDir({ 'pay.yml': PAYMENT });
  const stores2 = await storesFile(pay.dir, [{ name: 'local', site: 'http://localhost:4000' }]);
  expect(await suiteCommand(args(pay.dir, pay.out, { site: undefined, stores: stores2, allowTestPayment: 'localhots' }), capture().io, recorder())).toBe(0);
});

test('the table names the store in the record and error lines', () => {
  const cell = (store: string, exitCode: 0 | 2) => ({
    scenario: 'a',
    variant: 'published',
    labels: { store },
    status: exitCode ? ('error' as const) : ('pass' as const),
    exitCode,
    record: `a.${store}.published.jsonl`,
  });
  const manifest: SuiteManifest = {
    suiteSchemaVersion: 2,
    id: 'suite_X',
    startedAt: 0,
    site: 'https://one.example.com',
    stores: [
      { name: 'one', site: 'https://one.example.com' },
      { name: 'two', site: 'https://two.example.com' },
    ],
    variants: ['published'],
    cells: [cell('one', 0), cell('two', 2)],
    diffs: [],
    exitCode: 2,
  };
  const text = formatSuiteTable(manifest, 'runs/suite_X');
  expect(text).toMatch(/^a\s+one\s+PASS$/m);
  expect(text).toMatch(/^a\s+two\s+ERROR \(exit 2\)$/m);
  expect(text).toContain('  a one published: runs/suite_X/a.one.published.jsonl');
  expect(text).toContain('  a two published: run did not finish (exit 2)');
});

const CONTAINER_SCENARIO = 'start: /\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\noptions: { network: server, serverHosts: [127.0.0.1] }\n';

test('--server-container passes the same spec to every run', async () => {
  const { dir, out } = await workDir({ 'a.yml': CONTAINER_SCENARIO, 'b.yml': CONTAINER_SCENARIO });
  const fake = recorder();
  const saved = process.env.TAGREEVE_SERVER_CONTAINER_CONFIG;
  const savedSeam = process.env.TAGREEVE_TEST_SERVER_CONTAINER_CMD;
  const standIn = join(await tempDir('pw-standin-'), 'standin');
  await writeFile(standIn, '#!/bin/sh\nexit 0\n');
  await chmod(standIn, 0o755);
  process.env.TAGREEVE_TEST_SERVER_CONTAINER_CMD = standIn;
  process.env.TAGREEVE_SERVER_CONTAINER_CONFIG = Buffer.from('id=GTM-PWTEST1&env=1&auth=pw-fixture-auth').toString('base64');
  try {
    expect(await suiteCommand(args(dir, out, { serverContainer: true }), capture().io, fake)).toBe(0);
  } finally {
    if (saved === undefined) delete process.env.TAGREEVE_SERVER_CONTAINER_CONFIG;
    else process.env.TAGREEVE_SERVER_CONTAINER_CONFIG = saved;
    if (savedSeam === undefined) delete process.env.TAGREEVE_TEST_SERVER_CONTAINER_CMD;
    else process.env.TAGREEVE_TEST_SERVER_CONTAINER_CMD = savedSeam;
  }
  expect(fake.specs).toHaveLength(2);
  expect(fake.specs.every((s) => s.serverContainer?.configSource.kind === 'env')).toBe(true);
});

test('--server-container with a missing image exits 2 before any scenario and prints the message once', async () => {
  const { dir, out } = await workDir({ 'a.yml': CONTAINER_SCENARIO, 'b.yml': CONTAINER_SCENARIO });
  const fake = recorder();
  const docker = createFakeDocker();
  const c = capture();
  const env = { ...docker.env({ noImage: true, images: ['0.4.0'] }), TAGREEVE_SERVER_CONTAINER_CONFIG: Buffer.from('id=GTM-PWTEST1&env=1&auth=pw-fixture-auth').toString('base64') };
  const saved = { ...process.env };
  Object.assign(process.env, env);
  delete process.env.TAGREEVE_TEST_SERVER_CONTAINER_CMD;
  try {
    expect(await suiteCommand(args(dir, out, { serverContainer: true }), c.io, fake)).toBe(2);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    await rm(docker.dir, { recursive: true, force: true });
  }
  expect(fake.specs).toEqual([]);
  expect(Buffer.from(env.TAGREEVE_SERVER_CONTAINER_CONFIG, 'base64').toString()).toContain('pw-fixture-auth');
  expect(c.err()).not.toContain('pw-fixture-auth');
  expect(c.err()).not.toContain(env.TAGREEVE_SERVER_CONTAINER_CONFIG);
  expect(c.err().match(/is not available/g)).toHaveLength(1);
  expect(c.err()).toContain('tagreeve server-container build');
});

test('--server-container with a scenario that is not in server mode exits 2 before any run', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const fake = recorder();
  const c = capture();
  expect(await suiteCommand(args(dir, out, { serverContainer: true }), c.io, fake)).toBe(2);
  expect(fake.specs).toEqual([]);
  expect(c.err()).toContain('--server-container needs --network server');
});

test('without --server-container no run gets a server container spec', async () => {
  const { dir, out } = await workDir({ 'a.yml': CONTAINER_SCENARIO });
  const fake = recorder();
  expect(await suiteCommand(args(dir, out), capture().io, fake)).toBe(0);
  expect(fake.specs[0]).not.toHaveProperty('serverContainer');
});

test('--label goes to the manifest, the out folder and every spec', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const fake = recorder();
  expect(await suiteCommand(args(dir, out, { label: 'ca-307' }), capture().io, fake)).toBe(0);
  expect(fake.specs.map((s) => s.label)).toEqual(['ca-307']);
  expect((await manifestOf(out)).label).toBe('ca-307');
  const none = recorder();
  await suiteCommand(args(dir, join(out, 'again')), capture().io, none);
  expect(none.specs[0]).not.toHaveProperty('label');
  expect(await manifestOf(join(out, 'again'))).not.toHaveProperty('label');
});

test('labelRecord writes the label, the store and the variant on the run line and renames only a variant cell', async () => {
  const root = await tempDir('pw-label-');
  const writeRun = async (name: string): Promise<string> => {
    const path = join(root, name);
    await writeFile(path, `${JSON.stringify({ type: 'run', id: 'run_1', scenario: 's' })}\n{"type":"step","id":"step_1"}\n`);
    return path;
  };
  const labelled = await labelRecord(await writeRun('a.jsonl'), { label: 'x', out: root, site: 'https://x.example.com' });
  expect(labelled).toBe(join(root, 'a.jsonl'));
  const [first, second] = (await readFile(labelled, 'utf8')).split('\n');
  expect(JSON.parse(first!)).toMatchObject({ id: 'run_1', label: 'x' });
  expect(JSON.parse(first!)).not.toHaveProperty('variant');
  expect(second).toBe('{"type":"step","id":"step_1"}');

  const moved = await labelRecord(await writeRun('b.jsonl'), { label: 'x', store: 'se', variant: { name: 'ws', fileStem: 'a.se' }, out: root, site: 'https://shop.example.se/p?t=1' });
  expect(moved).toBe(join(root, 'a.se.ws.jsonl'));
  expect(JSON.parse((await readFile(moved, 'utf8')).split('\n')[0]!)).toMatchObject({ label: 'x', store: 'se', variant: 'ws', site: 'https://shop.example.se' });

  const plain = await writeRun('c.jsonl');
  const before = await readFile(plain, 'utf8');
  expect(await labelRecord(plain, { out: root, site: 'https://x.example.com' })).toBe(plain);
  expect(await readFile(plain, 'utf8')).toBe(before);
});

test('labelRecord writes U+2028 and U+2029 in the run line as escapes', async () => {
  const root = await tempDir('pw-label-sep-');
  const path = join(root, 'a.jsonl');
  const LS = String.fromCharCode(0x2028);
  const PS = String.fromCharCode(0x2029);
  await writeFile(path, `${JSON.stringify({ type: 'run', id: 'run_1', scenario: 's' })}\n{"type":"step","id":"step_1"}\n`);
  await labelRecord(path, { label: `a${LS}b${PS}c`, out: root, site: 'https://x.example.com' });
  const text = await readFile(path, 'utf8');
  expect(text).not.toContain(LS);
  expect(text).not.toContain(PS);
  expect(text).toContain('a\\u2028b\\u2029c');
  expect(JSON.parse(text.split('\n')[0]!)).toMatchObject({ label: `a${LS}b${PS}c` });
});

const OPTS = 'options:\n  withdrawWith: "#pw-cookie-settings"\n';
const consentScenario = (first = 'accept', options = OPTS, rules = '    - vendor: ga4\n') =>
  `start: /\n${options}steps:\n  - consent: ${first}\n  - visit: /\nexpect:\n  must:\n${rules}  mustNot: []\n`;
const STATES = ['accept', 'reject', 'none', 'withdraw'] as const;

async function expectNoRun(dir: string, out: string, extra: Partial<SuiteArgs>, text: RegExp): Promise<void> {
  const fake = recorder();
  const error = await suiteCommand(args(dir, out, extra), capture().io, fake).then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(UsageError);
  expect((error as UsageError).message).toMatch(text);
  expect(fake.specs).toHaveLength(0);
  await expect(readdir(out)).rejects.toThrow();
}

test('--consent makes one cell per state, with the scenario rules in its own cell only', async () => {
  const { dir, out } = await workDir({ 'a.yml': consentScenario() });
  const fake = recorder();
  expect(await suiteCommand(args(dir, out, { consent: [...STATES] }), capture().io, fake)).toBe(0);
  expect(fake.specs.map((s) => s.consentCell)).toEqual([...STATES]);
  expect(fake.specs.map((s) => s.parsed.expect.must.length)).toEqual([1, 0, 0, 0]);
  expect(fake.specs.map((s) => s.parsed.steps.map((x) => x.kind).join())).toEqual(['consent,visit', 'consent,visit', 'consent,visit', 'consent,wait,click,consent,visit']);
  expect(fake.specs.every((s) => s.variant?.fileStem === 'a' && s.variant.name === 'published')).toBe(true);
  const manifest = await manifestOf(out);
  expect(manifest.consent).toEqual([...STATES]);
  expect(manifest.cells.map((c) => c.labels.consent)).toEqual([...STATES]);
  expect(manifest.cells.map((c) => c.rulesSkipped)).toEqual([undefined, 1, 1, 1]);
});

test('--consent with a bad scenario or a missing withdrawWith exits 2 before any cell runs', async () => {
  const good = consentScenario();
  const cases: [Record<string, string>, RegExp, SuiteArgs['consent']][] = [
    [{ 'a.yml': good, 'b.yml': VALID }, /^b: /, ['accept']],
    [{ 'a.yml': good, 'b.yml': consentScenario('withdraw') }, /^b: /, ['accept']],
    [{ 'a.yml': consentScenario('accept', '') }, /withdrawWith/, ['accept', 'withdraw']],
  ];
  for (const [files, text, consent] of cases) {
    const { dir, out } = await workDir(files);
    await expectNoRun(dir, out, { consent }, text);
  }
});

test('a suite without --consent has no consent fields and keeps its file stems', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const fake = recorder();
  expect(await suiteCommand(args(dir, out), capture().io, fake)).toBe(0);
  expect(fake.specs[0]).not.toHaveProperty('consentCell');
  expect(fake.specs[0]!.variant).toEqual({ name: 'published', fileStem: 'a' });
  const manifest = await manifestOf(out);
  expect(manifest).not.toHaveProperty('consent');
  expect(manifest.cells.every((c) => c.labels.consent === undefined && !('rulesSkipped' in c))).toBe(true);
});

test('the table of a consent suite has a column per state and the records name the state', () => {
  const cell = (consent: string) => ({ scenario: 'a', variant: 'published', labels: { consent }, status: 'pass' as const, exitCode: 0 as const, record: `a.${consent}.published.jsonl` });
  const manifest: SuiteManifest = {
    suiteSchemaVersion: 3,
    id: 'suite_X',
    startedAt: 0,
    site: 'https://shop.example.com',
    stores: [],
    variants: ['published'],
    consent: [...STATES],
    cells: STATES.map(cell),
    diffs: [],
    exitCode: 0,
  };
  const lines = formatSuiteTable(manifest, 'runs/suite_X').split('\n');
  expect(lines[0]!.split(/\s+/)).toEqual(['scenario', ...STATES]);
  expect(lines[1]!.split(/\s+/)).toEqual(['a', 'PASS', 'PASS', 'PASS', 'PASS']);
  const records = lines.filter((l) => l.startsWith('  a '));
  expect(new Set(records).size).toBe(4);
  STATES.forEach((state, i) => expect(records[i]).toContain(` ${state} published:`));
});

test('a consent suite exits with the worst code of its cells', async () => {
  for (const [bad, code] of [[1, 1], [2, 2]] as const) {
    const { dir, out } = await workDir({ 'a.yml': consentScenario() });
    const fake = recorder((spec) => (spec.consentCell === 'reject' ? ({ code: bad, summary: bad === 1 ? failing(1).summary : undefined } as RunOutcome) : pass));
    expect(await suiteCommand(args(dir, out, { consent: ['accept', 'reject', 'none'] }), capture().io, fake)).toBe(code);
  }
});

test('--consent with --stores makes a cell per store and state and names the record', async () => {
  const { dir, out } = await workDir({ 'a.yml': consentScenario() });
  const stores = await storesFile(dir, [
    { name: 'se', site: 'https://shop.example.se' },
    { name: 'de', site: 'https://shop.example.de' },
  ]);
  const fake = recorder();
  expect(await suiteCommand(args(dir, out, { site: undefined, stores, consent: ['accept', 'reject'] }), capture().io, fake)).toBe(0);
  const manifest = await manifestOf(out);
  expect(manifest.cells.map((c) => [c.labels.store, c.labels.consent])).toEqual([['se', 'accept'], ['se', 'reject'], ['de', 'accept'], ['de', 'reject']]);
  expect(fake.specs.map((s) => [s.store, s.consentCell, s.variant?.fileStem])).toEqual([['se', 'accept', 'a.se'], ['se', 'reject', 'a.se'], ['de', 'accept', 'a.de'], ['de', 'reject', 'a.de']]);
  const root = await tempDir('pw-label-');
  const path = join(root, 'x.jsonl');
  await writeFile(path, `${JSON.stringify({ type: 'run', id: 'run_1', scenario: 'a' })}\n`);
  const moved = await labelRecord(path, { store: 'se', consentCell: 'reject', variant: { name: 'published', fileStem: 'a.se' }, out: root, site: 'https://shop.example.se/p' });
  expect(moved).toBe(join(root, 'a.se.reject.published.jsonl'));
  expect(JSON.parse((await readFile(moved, 'utf8')).split('\n')[0]!)).toMatchObject({ store: 'se', consentCell: 'reject' });
});

test('labelRecord without a consent state writes no consentCell and keeps the file name', async () => {
  const root = await tempDir('pw-label-');
  const path = join(root, 'x.jsonl');
  await writeFile(path, `${JSON.stringify({ type: 'run', id: 'run_1', scenario: 'a' })}\n`);
  const moved = await labelRecord(path, { variant: { name: 'published', fileStem: 'a' }, out: root, site: 'https://x.example.com' });
  expect(moved).toBe(join(root, 'a.published.jsonl'));
  expect(JSON.parse((await readFile(moved, 'utf8')).split('\n')[0]!)).not.toHaveProperty('consentCell');
});

async function inProject<T>(files: Record<string, string>, body: (root: string) => Promise<T>): Promise<T> {
  const root = await tempDir('pw-suite-proj-');
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(root, name, '..'), { recursive: true });
    await writeFile(join(root, name), text);
  }
  const before = process.cwd();
  process.chdir(root);
  try {
    return await body(root);
  } finally {
    process.chdir(before);
  }
}

const STORES = JSON.stringify({
  storesSchemaVersion: 1,
  stores: [
    { name: 'one', site: 'https://one.example.com' },
    { name: 'two', site: 'https://two.example.com' },
  ],
});
const PROJECT = {
  'tagreeve/scenarios/a.yml': VALID,
  'tagreeve/trackers.json': '[]',
  'tagreeve/stores.json': STORES,
  'tagreeve/autoconsent/rules.json': '{}',
};

function bare(extra: Partial<SuiteArgs> = {}): SuiteArgs {
  const { dir, site, ...rest } = args('', 'out', extra);
  void dir;
  void site;
  return { ...rest, ...extra };
}

test('suite with no folder and no site uses the default folder, tracker list, rules and stores', async () => {
  await inProject(PROJECT, async (root) => {
    const fake = recorder();
    const c = capture();
    expect(await suiteCommand(bare({ out: join(root, 'out'), json: true }), c.io, fake)).toBe(0);
    expect(fake.specs.map((s) => [s.scenarioName, s.site])).toEqual([
      ['a', 'https://one.example.com'],
      ['a', 'https://two.example.com'],
    ]);
    expect(fake.specs[0]!.autoconsentRules).toEqual(['tagreeve/autoconsent/rules.json']);
    const manifest = JSON.parse(c.out()) as SuiteManifest;
    expect(manifest.defaults).toEqual([
      { setting: 'scenarios', path: 'tagreeve/scenarios' },
      { setting: 'trackerList', path: 'tagreeve/trackers.json' },
      { setting: 'autoconsentRules', path: 'tagreeve/autoconsent/rules.json' },
      { setting: 'stores', path: 'tagreeve/stores.json' },
    ]);
    expect(c.out()).not.toContain(root);
  });
});

test('the text table has one Defaults line, and none without a default', async () => {
  await inProject(PROJECT, async (root) => {
    const c = capture();
    await suiteCommand(bare({ out: join(root, 'out') }), c.io, recorder());
    expect(c.out().match(/^Defaults: /gm)).toHaveLength(1);
    expect(c.out()).toContain('tagreeve/stores.json (stores)');
  });
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const c = capture();
  await suiteCommand(args(dir, out), c.io, recorder());
  expect(c.out()).not.toContain('Defaults:');
});

test('a flag replaces its default, --site means stores.json is not used, and no key is written without defaults', async () => {
  await inProject(PROJECT, async (root) => {
    const fake = recorder();
    const c = capture();
    const a = bare({ out: join(root, 'out'), json: true, site: 'https://flag.example.com', trackerList: 'tagreeve/trackers.json', autoconsentRules: ['other.json'] });
    expect(await suiteCommand(a, c.io, fake)).toBe(0);
    expect(fake.specs.map((s) => s.site)).toEqual(['https://flag.example.com']);
    expect(fake.specs[0]!.autoconsentRules).toEqual(['other.json']);
    expect((JSON.parse(c.out()) as SuiteManifest).defaults).toEqual([{ setting: 'scenarios', path: 'tagreeve/scenarios' }]);
  });
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const c = capture();
  await suiteCommand(args(dir, out, { json: true }), c.io, recorder());
  expect(JSON.parse(c.out())).not.toHaveProperty('defaults');
});

test('suite with no site and no stores file, or no folder, names what is missing', async () => {
  await inProject({ 'tagreeve/scenarios/a.yml': VALID }, async () => {
    const c = capture();
    const message = await usageMessage(suiteCommand(bare(), c.io, recorder()));
    expect(message).toContain('--site');
    expect(message).toContain('--stores');
    expect(message).toContain('tagreeve/stores.json');
  });
  await inProject({}, async () => {
    const c = capture();
    expect(await usageMessage(suiteCommand(bare({ site: 'https://x.example.com' }), c.io, recorder()))).toContain('tagreeve/scenarios');
  });
});

test('--allow-test-payment needs --site or --stores on the command line, also when tagreeve/stores.json holds the host', async () => {
  const stores = JSON.stringify({ storesSchemaVersion: 1, stores: [{ name: 'local', site: 'http://localhost:3000' }] });
  await inProject({ ...PROJECT, 'tagreeve/stores.json': stores }, async (root) => {
    const fake = recorder();
    const c = capture();
    expect(await usageMessage(suiteCommand(bare({ out: join(root, 'out'), allowTestPayment: 'localhost' }), c.io, fake))).toContain('--allow-test-payment');
    expect(fake.specs).toEqual([]);
  });
});

const BASELINE_STATE = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied' } as const;

async function cellRecord(root: string, name: string, events: string[], ids: Record<string, Record<string, string>> = {}) {
  const runId = newId('run');
  const run = { type: 'run', id: runId, recordSchemaVersion: 4, scenario: name, site: 'https://shop.example.com', startedAt: 0, variant: 'published' };
  const epoch = { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 0, endT: null, source: 'test', label: 'undecided', state: BASELINE_STATE };
  const hits = events.map((event, i) => ({
    type: 'hit', id: newId('hit'), runId, stepId: null, requestId: newId('request'), t: i, vendor: 'ga4', event,
    consent: { ...BASELINE_STATE, raw: {} }, ids: ids[event] ?? {}, page: 'https://shop.example.com/', transport: 'GET', params: {},
  }));
  const path = join(root, `${name}-${events.join('-')}.jsonl`);
  await writeFile(path, [run, epoch, ...hits].map((r) => JSON.stringify(r)).join('\n') + '\n');
  return path;
}

async function saveBaseline(folder: string, file: string, events: string[]) {
  const record = await cellRecord(await tempDir('pw-base-rec-'), 'base', events);
  const { readRun } = await import('@tagreeve/core');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, file), JSON.stringify(buildBaseline(await readRun(record), false)));
}

test('suite --baseline marks a drifting cell FAIL, exits 1 and records the counts in the manifest', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await saveBaseline(folder, 'a.json', ['page_view']);
  await saveBaseline(folder, 'b.json', ['page_view']);
  const events: Record<string, string[]> = { a: ['page_view'], b: ['page_view', 'add_to_cart'] };
  const rec = recorder(async (spec) => ({ code: 0, summary: pass.summary, path: await cellRecord(spec.out, spec.scenarioName, events[spec.scenarioName]!) }));
  const c = capture();
  expect(await suiteCommand(args(dir, out, { baseline: folder }), c.io, rec)).toBe(1);
  expect(c.out()).toMatch(/b\s+FAIL \(baseline drift\)/);
  expect(c.out()).toMatch(/a\s+PASS\n/);
  expect(c.out()).toContain('b published: b.json: 1 added, 0 removed');
  const manifest = JSON.parse(await readFile(join(out, (await readdir(out))[0]!, 'suite.json'), 'utf8')) as SuiteManifest;
  expect(manifest.suiteSchemaVersion).toBe(3);
  expect(manifest.exitCode).toBe(1);
  const cell = (name: string) => manifest.cells.find((x) => x.scenario === name)!;
  expect(cell('b')).toMatchObject({ status: 'fail', exitCode: 1, baseline: { file: 'b.json', drift: true, added: 1, removed: 0, countChanges: 0 } });
  expect(cell('a')).toMatchObject({ status: 'pass', exitCode: 0, baseline: { file: 'a.json', drift: false } });
});

async function runDriftSuite(baselines: Record<string, string[]>, records: Record<string, string[]>, extra: Partial<SuiteArgs> = {}, ids: Record<string, Record<string, string>> = {}, outcome: RunOutcome = pass) {
  const { dir, out } = await workDir(Object.fromEntries(Object.keys(records).map((n) => [`${n}.yml`, VALID])));
  const folder = join(dir, '..', 'baselines');
  for (const [name, events] of Object.entries(baselines)) await saveBaseline(folder, `${name}.json`, events);
  const rec = recorder(async (spec) => ({ ...outcome, path: await cellRecord(spec.out, spec.scenarioName, records[spec.scenarioName]!, ids) }));
  const c = capture();
  const code = await suiteCommand(args(dir, out, { baseline: folder, ...extra }), c.io, rec);
  return { code, c, folder, out, ...(await readSuite(out)) };
}

const cellOf = (manifest: SuiteManifest, name: string) => manifest.cells.find((x) => x.scenario === name)!;

test('suite --baseline puts the change lines in the cell and prints them under its count line, with no ID value', async () => {
  const { code, c, folder, suiteDir, manifest } = await runDriftSuite({ b: ['page_view', 'begin_checkout'] }, { b: ['page_view', 'add_to_cart'] }, {}, { add_to_cart: { cid: 'PWVALUE0001' } });
  const record = join(suiteDir, cellOf(manifest, 'b').record!);
  expect(await readFile(record, 'utf8')).toContain('PWVALUE0001');
  expect(code).toBe(1);
  expect(manifest.suiteSchemaVersion).toBe(3);
  const expected = compareBaseline(await readBaseline(join(folder, 'b.json')), await readRun(record)).changes;
  const changes = cellOf(manifest, 'b').baseline!.changes!;
  expect(changes).toEqual(expected);
  expect(changes).toHaveLength(2);
  expect(changes.find((l) => l.startsWith('added ga4 add_to_cart'))).toContain('cid');
  expect(changes.find((l) => l.startsWith('removed ga4 begin_checkout'))).toBeDefined();
  const lines = c.out().split('\n');
  const at = lines.indexOf('  b published: b.json: 1 added, 1 removed');
  expect(at).toBeGreaterThan(-1);
  expect(lines.slice(at + 1, at + 3).sort()).toEqual(changes.map((l) => `    ${l}`).sort());
  expect(c.out()).not.toContain('PWVALUE0001');
  expect(await readFile(join(suiteDir, 'suite.json'), 'utf8')).not.toContain('PWVALUE0001');
});

test('suite --baseline shows the first 20 change lines and "and <n> more", while suite.json and --json hold all', async () => {
  const many = (n: number) => ['page_view', ...Array.from({ length: n }, (_, i) => `event_${String(i).padStart(2, '0')}`)];
  const { c, manifest } = await runDriftSuite({ a: ['page_view'], b: ['page_view'] }, { a: many(25), b: many(20) });
  const a = cellOf(manifest, 'a').baseline!.changes!;
  const b = cellOf(manifest, 'b').baseline!.changes!;
  expect(a).toHaveLength(25);
  expect(b).toHaveLength(20);
  const lines = c.out().split('\n');
  const countA = lines.findIndex((l) => l.startsWith('  a published: a.json: 25 added'));
  expect(lines.slice(countA + 1, countA + 22)).toEqual([...a.slice(0, 20).map((l) => `    ${l}`), '    and 5 more']);
  const countB = lines.findIndex((l) => l.startsWith('  b published: b.json: 20 added'));
  expect(lines.slice(countB + 1, countB + 21)).toEqual(b.map((l) => `    ${l}`));
  expect(lines.slice(countB + 1).some((l, i) => i < 21 && l.includes('more'))).toBe(false);
  const json = await runDriftSuite({ a: ['page_view'] }, { a: many(25) }, { json: true });
  expect((JSON.parse(json.c.out()) as SuiteManifest).cells[0]!.baseline!.changes).toHaveLength(25);
});

test('suite --baseline: a cell that exited 2 or ran without a baseline has no baseline field and no change line', async () => {
  const unfinished = await runDriftSuite({ a: ['page_view'], b: ['page_view'] }, { a: ['page_view', 'add_to_cart'], b: ['page_view', 'add_to_cart'] }, {}, {}, { code: 2 });
  expect(await readFile(join(unfinished.folder, 'b.json'), 'utf8')).not.toContain('add_to_cart');
  expect(await readFile(join(unfinished.suiteDir, cellOf(unfinished.manifest, 'b').record!), 'utf8')).toContain('add_to_cart');
  expect(cellOf(unfinished.manifest, 'b')).not.toHaveProperty('baseline');
  expect(unfinished.c.out()).not.toMatch(/^\s*(added|removed) ga4/m);
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const rec = recorder(async (spec) => ({ ...pass, path: await cellRecord(spec.out, spec.scenarioName, ['page_view', 'add_to_cart']) }));
  const c = capture();
  await suiteCommand(args(dir, out), c.io, rec);
  expect((await readSuite(out)).manifest.cells[0]).not.toHaveProperty('baseline');
  expect(c.out()).not.toMatch(/^\s*(added|removed) ga4/m);
  const compared = await runDriftSuite({ a: ['page_view'] }, { a: ['page_view', 'add_to_cart'] });
  expect(cellOf(compared.manifest, 'a').baseline!.changes).toHaveLength(1);
});

const GTM_BLOCKED = { kind: 'vendorHostBlocked', detail: 'www.googletagmanager.com (ga4, google-ads): 1 request failed with net::ERR_CONNECTION_REFUSED. A DNS or ad-block filter on this machine may block it.' };
const blockedOutcome = (flags: { kind: string; detail: string }[]): RunOutcome => ({ code: 0, summary: { ok: true, pass: true, flags } as unknown as RunOutcome['summary'] });

test('suite --baseline marks the removed line of a blocked vendor in the text, and --json and suite.json stay unmarked', async () => {
  const text = await runDriftSuite({ b: ['page_view', 'begin_checkout'] }, { b: ['page_view'] }, {}, {}, blockedOutcome([GTM_BLOCKED]));
  const changes = cellOf(text.manifest, 'b').baseline!.changes!;
  expect(changes).toHaveLength(1);
  expect(changes[0]!.startsWith('removed ga4 begin_checkout')).toBe(true);
  const lines = text.c.out().split('\n');
  const at = lines.indexOf('  b published: b.json: 0 added, 1 removed');
  expect(at).toBeGreaterThan(-1);
  expect(lines[at + 1]).toBe(`    ${changes[0]} (vendor host blocked)`);
  expect(lines.indexOf('Baseline drift')).toBeLessThan(at);
  expect(text.code).toBe(1);
  expect(cellOf(text.manifest, 'b').status).toBe('fail');
  expect(changes).toEqual(compareBaseline(await readBaseline(join(text.folder, 'b.json')), await readRun(join(text.suiteDir, cellOf(text.manifest, 'b').record!))).changes);

  const json = await runDriftSuite({ b: ['page_view', 'begin_checkout'] }, { b: ['page_view'] }, { json: true }, {}, blockedOutcome([GTM_BLOCKED]));
  const printed = JSON.parse(json.c.out()) as SuiteManifest;
  expect(printed.cells[0]!.baseline!.changes).toHaveLength(1);
  expect(printed.cells[0]!.baseline!.changes!.some((l) => l.includes('vendor host blocked'))).toBe(false);
  expect(printed).toEqual(json.manifest);
});

test('formatSuiteTable marks a copy and leaves the manifest it is given as it was', () => {
  const line = 'removed ga4 begin_checkout [epoch undecided]: analytics=denied; ids: none';
  expect(line.startsWith('removed ga4 ')).toBe(true);
  const manifest: SuiteManifest = {
    suiteSchemaVersion: 3, id: 'suite_X', startedAt: 0, site: 'https://shop.example.com', stores: [], variants: ['published'],
    cells: [{ scenario: 'b', variant: 'published', labels: {}, status: 'fail', exitCode: 1, record: 'b.published.jsonl', baseline: { file: 'b.json', drift: true, added: 0, removed: 1, countChanges: 0, changes: [line] } }],
    diffs: [], exitCode: 1,
  };
  const before = structuredClone(manifest);
  const marked = formatSuiteTable(manifest, 'runs/suite_X', new Set(), new Map([[manifest.cells[0]!, new Set(['ga4'])]]));
  expect(marked.split('\n')).toContain(`    ${line} (vendor host blocked)`);
  expect(manifest).toEqual(before);
  const plain = formatSuiteTable(manifest, 'runs/suite_X');
  expect(plain.split('\n')).toContain(`    ${line}`);
  expect(plain).not.toContain('vendor host blocked');
});

test('suite --baseline marks each cell by its own flags, and the 20-line cap counts the same', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await saveBaseline(folder, 'a.json', ['page_view', 'begin_checkout']);
  await saveBaseline(folder, 'b.json', ['page_view', 'begin_checkout']);
  const outcomes: Record<string, RunOutcome> = { a: blockedOutcome([GTM_BLOCKED]), b: blockedOutcome([]) };
  expect(outcomes.b!.summary!.flags.some((f) => f.kind === 'vendorHostBlocked')).toBe(false);
  const rec = recorder(async (spec) => ({ ...outcomes[spec.scenarioName]!, path: await cellRecord(spec.out, spec.scenarioName, ['page_view']) }));
  const c = capture();
  await suiteCommand(args(dir, out, { baseline: folder }), c.io, rec);
  const lines = c.out().split('\n');
  const a = lines.indexOf('  a published: a.json: 0 added, 1 removed');
  const b = lines.indexOf('  b published: b.json: 0 added, 1 removed');
  expect(lines[a + 1]).toMatch(/^    removed ga4 begin_checkout .* \(vendor host blocked\)$/);
  expect(lines[b + 1]).toMatch(/^    removed ga4 begin_checkout /);
  expect(lines[b + 1]).not.toContain('vendor host blocked');

  const many = ['page_view', ...Array.from({ length: 25 }, (_, i) => `event_${String(i).padStart(2, '0')}`)];
  const capped = await runDriftSuite({ a: many }, { a: ['page_view'] }, {}, {}, blockedOutcome([GTM_BLOCKED]));
  const all = cellOf(capped.manifest, 'a').baseline!.changes!;
  expect(all).toHaveLength(25);
  expect(all.some((l) => l.includes('vendor host blocked'))).toBe(false);
  const out2 = capped.c.out().split('\n');
  const head = out2.findIndex((l) => l.startsWith('  a published: a.json: 0 added, 25 removed'));
  expect(out2.slice(head + 1, head + 22)).toEqual([...all.slice(0, 20).map((l) => `    ${l} (vendor host blocked)`), '    and 5 more']);
  expect(await readFile(join(capped.suiteDir, 'suite.json'), 'utf8')).not.toContain('vendor host blocked');
});

test('suite --baseline with a --by-page baseline lists the masked page path and no host', async () => {
  const demo = (name: string) => fileURLToPath(new URL(`../../../site/demo/${name}.jsonl`, import.meta.url));
  const { dir, out } = await workDir({ 'a.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await mkdir(folder, { recursive: true });
  const baseline = buildBaseline(await readRun(demo('reject')), true);
  expect(baseline.byPage).toBe(true);
  await writeFile(join(folder, 'a.json'), JSON.stringify(baseline));
  let copied = '';
  const rec = recorder(async (spec) => {
    copied = join(spec.out, 'a-demo.jsonl');
    await copyFile(demo('accept'), copied);
    return { ...pass, path: copied };
  });
  await suiteCommand(args(dir, out, { baseline: folder }), capture().io, rec);
  const { manifest } = await readSuite(out);
  const changes = manifest.cells[0]!.baseline!.changes!;
  expect(changes).toEqual(compareBaseline(baseline, await readRun(copied)).changes);
  expect(changes.length).toBeGreaterThan(0);
  expect(changes.some((l) => l.includes(', page /'))).toBe(true);
  expect(changes.some((l) => l.includes('://'))).toBe(false);
});

test('suite --baseline: every compared cell has changes, and only a drifted cell prints them', async () => {
  const { c, folder, suiteDir, manifest } = await runDriftSuite(
    { a: ['page_view'], b: ['page_view', 'begin_checkout'], c: ['page_view'] },
    { a: ['page_view', 'page_view'], b: ['page_view', 'page_view'], c: ['page_view'] },
  );
  expect(cellOf(manifest, 'a').baseline).toMatchObject({ drift: false, countChanges: 1 });
  expect(compareBaseline(await readBaseline(join(folder, 'c.json')), await readRun(join(suiteDir, cellOf(manifest, 'c').record!))).changes).toEqual([]);
  expect(cellOf(manifest, 'c').baseline).toMatchObject({ file: 'c.json', drift: false, added: 0, removed: 0, countChanges: 0 });
  expect(cellOf(manifest, 'c').baseline!.changes).toEqual([]);
  const aChanges = cellOf(manifest, 'a').baseline!.changes!;
  expect(aChanges).toHaveLength(1);
  expect(aChanges[0]).toMatch(/^count ga4 page_view/);
  const bChanges = cellOf(manifest, 'b').baseline!.changes!;
  expect(bChanges.some((l) => l.startsWith('count ga4 page_view'))).toBe(true);
  expect(bChanges.some((l) => l.startsWith('removed ga4 begin_checkout'))).toBe(true);
  const out = c.out();
  expect(out).not.toContain('a published: a.json');
  expect(out).not.toContain('c published: c.json');
  const lines = out.split('\n');
  const at = lines.findIndex((l) => l.startsWith('  b published: b.json'));
  expect(lines.slice(at + 1, at + 3).sort()).toEqual(bChanges.map((l) => `    ${l}`).sort());
  expect(lines.filter((l) => l.includes('count ga4'))).toHaveLength(1);
});

async function pushRecord(root: string, name: string, pushes: Record<string, unknown>[], embedded: string[] = []) {
  const path = await cellRecord(root, name, ['page_view']);
  const runId = (JSON.parse((await readFile(path, 'utf8')).split('\n')[0]!) as { id: string }).id;
  const lines = pushes.map((item, i) => ({
    type: 'dataLayerEvent', id: newId('dataLayerEvent'), runId, stepId: null, t: i + 1, event: String(item.event), gtmUniqueEventId: null,
    args: [item], isConsentCommand: false, frame: embedded.includes(String(item.event)) ? { main: false, n: 1 } : { main: true, n: 0 },
  }));
  await writeFile(path, (await readFile(path, 'utf8')) + lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return path;
}

async function pathSuite(json: boolean, extraBaselinePush: Record<string, unknown>[] = [], options: { baselineEmbedded?: string[]; extraRunPush?: Record<string, unknown>[] } = {}) {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  const { readRun: read } = await import('@tagreeve/core');
  const before = [{ event: 'purchase', value: 1, 'ecommerce.fake1': 'x', 'ecommerce.fake2': 'x' }, ...extraBaselinePush];
  const now = [{ event: 'purchase', value: 'one', 'ecommerce.fake3': 'x' }, ...(options.extraRunPush ?? [])];
  const same = [{ event: 'purchase', value: 1 }];
  await mkdir(folder, { recursive: true });
  for (const [name, pushes] of [['a', before], ['b', same]] as const) {
    const record = await pushRecord(await tempDir('pw-base-rec-'), 'base', [...pushes], name === 'a' ? options.baselineEmbedded : []);
    await writeFile(join(folder, `${name}.json`), JSON.stringify(buildBaseline(await read(record), false)));
  }
  const rec = recorder(async (spec) => ({ code: 0, summary: pass.summary, path: await pushRecord(spec.out, spec.scenarioName, spec.scenarioName === 'a' ? now : same) }));
  const c = capture();
  const code = await suiteCommand(args(dir, out, { baseline: folder, json }), c.io, rec);
  const { manifest } = await readSuite(out);
  return { code, manifest, lines: c.err().split('\n') };
}

test('suite --baseline folds the per-path dataLayer warnings of a cell into one line of counts in text mode', async () => {
  const { code, manifest, lines } = await pathSuite(false);
  expect(code).toBe(0);
  expect(manifest.cells.map((x) => x.status)).toEqual(['pass', 'pass']);
  const summary = lines.filter((l) => l.startsWith('Warning: a published: dataLayer paths changed'));
  expect(summary).toHaveLength(1);
  expect(summary[0]).toMatch(/2 missing, 1 new, 1 type change\b/);
  expect(summary[0]).not.toMatch(/moved|ecommerce|fake|value/);
  for (const text of ['dataLayer missing path', 'dataLayer new path', 'dataLayer type change']) expect(lines.some((l) => l.includes(text))).toBe(false);
  expect(lines.some((l) => l.startsWith('Warning: b published: dataLayer paths changed'))).toBe(false);
});

test('suite --baseline --json prints the same folded warnings on stderr as text mode and the same manifest', async () => {
  const setup: Parameters<typeof pathSuite> extends [unknown, ...infer R] ? R : never = [[{ event: 'view_item' }], { baselineEmbedded: ['view_item'], extraRunPush: [{ event: 'view_item' }] }];
  const text = await pathSuite(false, ...setup);
  const json = await pathSuite(true, ...setup);
  const warnings = (lines: string[]) => lines.filter((l) => l.startsWith('Warning:'));
  expect(warnings(json.lines)).toEqual(warnings(text.lines));
  expect(json.lines.filter((l) => l === 'Warning: a published: dataLayer events moved frame: 1 from embedded to main. Run with --json for the events.')).toHaveLength(1);
  expect(json.lines.filter((l) => l === 'Warning: a published: dataLayer paths changed: 2 missing, 1 new, 1 type change. Run with --json for the paths.')).toHaveLength(1);
  for (const text of ['dataLayer missing path', 'dataLayer new path', 'dataLayer type change', 'dataLayer removed event view_item', 'dataLayer new event view_item']) {
    expect(json.lines.some((l) => l.includes(text))).toBe(false);
  }
  expect(json.manifest.suiteSchemaVersion).toBe(3);
  expect(json.code).toBe(text.code);
  expect(json.manifest.cells.map((x) => x.status)).toEqual(text.manifest.cells.map((x) => x.status));
  for (const cell of json.manifest.cells) {
    expect(Object.keys(cell.baseline!).sort()).toEqual(['added', 'changes', 'countChanges', 'drift', 'file', 'removed']);
    expect(cell.baseline).toEqual(text.manifest.cells.find((x) => x.scenario === cell.scenario)!.baseline);
  }
});

test('suite --baseline in text mode keeps event warnings as their own lines next to the path summary', async () => {
  const { lines } = await pathSuite(false, [{ event: 'view_item' }]);
  expect(lines.filter((l) => l.startsWith('Warning: a published: dataLayer removed event view_item'))).toHaveLength(1);
  expect(lines.filter((l) => l.startsWith('Warning: a published: dataLayer paths changed'))).toHaveLength(1);
});

async function readSuite(out: string): Promise<{ suiteDir: string; manifest: SuiteManifest }> {
  const suiteDir = join(out, (await readdir(out))[0]!);
  return { suiteDir, manifest: JSON.parse(await readFile(join(suiteDir, 'suite.json'), 'utf8')) as SuiteManifest };
}

async function unfinishedPair(baselined: boolean) {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await saveBaseline(folder, 'a.json', ['page_view']);
  await saveBaseline(folder, 'b.json', ['page_view']);
  const rec = recorder(async (spec) =>
    spec.scenarioName === 'a'
      ? { code: 0, summary: pass.summary, path: await cellRecord(spec.out, 'a', ['page_view']) }
      : { code: 2, path: await cellRecord(spec.out, 'b', ['page_view', 'add_to_cart']) },
  );
  const c = capture();
  const code = await suiteCommand(args(dir, out, baselined ? { baseline: folder } : {}), c.io, rec);
  return { code, c, ...(await readSuite(out)) };
}

test('suite --baseline does not compare a cell whose run exited 2 after writing a record', async () => {
  const { code, c, suiteDir, manifest } = await unfinishedPair(true);
  expect(code).toBe(2);
  const b = manifest.cells.find((x) => x.scenario === 'b')!;
  expect(b).toMatchObject({ status: 'error', exitCode: 2 });
  expect(b.record).toBeDefined();
  expect(Object.keys(b).sort()).toEqual(['exitCode', 'labels', 'record', 'scenario', 'status', 'variant']);
  expect(manifest.cells.find((x) => x.scenario === 'a')).toMatchObject({ baseline: { file: 'a.json', drift: false } });
  expect(c.out()).not.toContain('  b published: b.json:');
  expect(c.out()).not.toContain('Baseline drift');
  expect(c.out().split('\n')).toContain(`  b published: run did not finish (exit 2), details in ${join(suiteDir, b.record!)}, baseline not compared`);
  expect(c.err().split('\n').some((l) => l.startsWith('Warning: a published:'))).toBe(true);
  expect(c.err().split('\n').some((l) => l.startsWith('Warning: b published:'))).toBe(false);
});

test('suite without --baseline prints the Errors line of an unfinished cell with no baseline text', async () => {
  const { code, c, suiteDir, manifest } = await unfinishedPair(false);
  expect(code).toBe(2);
  const b = manifest.cells.find((x) => x.scenario === 'b')!;
  expect(b.exitCode).toBe(2);
  expect(b).not.toHaveProperty('baseline');
  expect(c.out()).toMatch(/^ {2}b published: run did not finish \(exit 2\)/m);
  expect(c.out().split('\n')).toContain(`  b published: run did not finish (exit 2), details in ${join(suiteDir, b.record!)}`);
  expect(c.out()).not.toContain('baseline not compared');
});

test('suite --baseline: a run that exited 2 with no record says the baseline was not compared', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await saveBaseline(folder, 'a.json', ['page_view']);
  await saveBaseline(folder, 'b.json', ['page_view']);
  const rec = recorder(async (spec) =>
    spec.scenarioName === 'a' ? { code: 0, summary: pass.summary, path: await cellRecord(spec.out, 'a', ['page_view']) } : { code: 2, error: 'Run failed: banner not shown\n' },
  );
  const c = capture();
  expect(await suiteCommand(args(dir, out, { baseline: folder }), c.io, rec)).toBe(2);
  const b = (await readSuite(out)).manifest.cells.find((x) => x.scenario === 'b')!;
  expect(b.exitCode).toBe(2);
  expect(b).not.toHaveProperty('record');
  expect(b).not.toHaveProperty('baseline');
  expect(c.out().split('\n')).toContain('  b published: run did not finish (exit 2), details in the stderr above, baseline not compared');
});

test('suite --baseline still compares a finished cell: drift fails a warn cell and keeps the counts of a fail cell', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await saveBaseline(folder, 'a.json', ['page_view']);
  await saveBaseline(folder, 'b.json', ['page_view']);
  const rec = recorder(async (spec) => ({
    ...(spec.scenarioName === 'a' ? failing(1, undefined, 'warn') : failing(1)),
    path: await cellRecord(spec.out, spec.scenarioName, ['page_view', 'add_to_cart']),
  }));
  const c = capture();
  expect(await suiteCommand(args(dir, out, { baseline: folder }), c.io, rec)).toBe(1);
  const { manifest } = await readSuite(out);
  const a = manifest.cells.find((x) => x.scenario === 'a')!;
  const b = manifest.cells.find((x) => x.scenario === 'b')!;
  expect(a).toMatchObject({ status: 'fail', exitCode: 1, baseline: { drift: true } });
  expect(a).not.toHaveProperty('failed');
  expect(cellText(a)).toBe('FAIL (baseline drift)');
  expect(b).toMatchObject({ status: 'fail', exitCode: 1, failed: { rules: 1, checks: [] }, baseline: { drift: true } });
});

test('suite --baseline with real records: a finished cell reports drift, the same cell with exit 2 is not compared', async () => {
  const demo = (name: string) => fileURLToPath(new URL(`../../../site/demo/${name}.jsonl`, import.meta.url));
  const runWith = async (outcome: { code: 0 | 2; summary?: RunOutcome['summary'] }) => {
    const { dir, out } = await workDir({ 'a.yml': VALID });
    const folder = join(dir, '..', 'baselines');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'a.json'), JSON.stringify(buildBaseline(await readRun(demo('reject')), false)));
    const rec = recorder(async (spec) => {
      const path = join(spec.out, 'a-demo.jsonl');
      await copyFile(demo('accept'), path);
      return { ...outcome, path };
    });
    const c = capture();
    const code = await suiteCommand(args(dir, out, { baseline: folder }), c.io, rec);
    return { code, c, ...(await readSuite(out)) };
  };
  const finished = await runWith({ code: 0, summary: pass.summary });
  expect(finished.code).toBe(1);
  expect(finished.manifest.cells[0]!.baseline!.drift).toBe(true);
  expect(finished.manifest.cells[0]!.baseline!.added).toBeGreaterThan(0);
  expect(finished.c.out()).toMatch(/Baseline drift\n {2}a published: a\.json:/);
  const unfinished = await runWith({ code: 2 });
  expect(unfinished.code).toBe(2);
  expect(unfinished.manifest.cells[0]).not.toHaveProperty('baseline');
  expect(unfinished.c.out()).not.toContain('Baseline drift');
  expect(unfinished.c.out()).toMatch(/^ {2}a published: run did not finish \(exit 2\).*, baseline not compared$/m);
});

test('suite --baseline exits 2 before any run and lists every missing file, store and variant names included', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await saveBaseline(folder, 'a.se.json', ['page_view']);
  const stores = join(dir, '..', 'stores.json');
  await writeFile(stores, JSON.stringify({ storesSchemaVersion: 1, stores: [{ name: 'se', site: 'https://se.example.com' }] }));
  const rec = recorder();
  const c = capture();
  const code = await suiteCommand(args(dir, out, { site: undefined, stores, baseline: folder, variants: [{ name: 'published' }] }), c.io, rec);
  expect(code).toBe(2);
  expect(rec.specs).toHaveLength(0);
  expect(c.err()).toContain(join(folder, 'b.se.json'));
  expect(c.err()).not.toContain('a.se.json');
  await expect(readdir(out)).rejects.toThrow();
});

test('a skipped handoff scenario needs no baseline file', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'h.yml': HANDOFF });
  const folder = join(dir, '..', 'baselines');
  await saveBaseline(folder, 'a.json', ['page_view']);
  const rec = recorder(async (spec) => ({ code: 0, summary: pass.summary, path: await cellRecord(spec.out, spec.scenarioName, ['page_view']) }));
  expect(await suiteCommand(args(dir, out, { baseline: folder }), capture().io, rec)).toBe(0);
});

test('a bare --baseline uses tagreeve/baselines and names it in the defaults', async () => {
  await inProject({ 'tagreeve/scenarios/a.yml': VALID }, async (root) => {
    await saveBaseline(join(root, 'tagreeve/baselines'), 'a.json', ['page_view']);
    const rec = recorder(async (spec) => ({ code: 0, summary: pass.summary, path: await cellRecord(spec.out, spec.scenarioName, ['page_view']) }));
    const c = capture();
    expect(await suiteCommand(bare({ site: 'https://shop.example.com', baselineDefault: true, out: join(root, 'out') }), c.io, rec)).toBe(0);
    expect(c.out()).toContain('tagreeve/baselines (baseline)');
  });
});

test('cell text for a drifting cell', () => {
  expect(cellText({ status: 'fail', exitCode: 1, baseline: { drift: true } })).toBe('FAIL (baseline drift)');
  expect(cellText({ status: 'fail', exitCode: 1, failed: { rules: 1, checks: [] }, baseline: { drift: true } })).toBe('FAIL: 1 rule, baseline drift');
  expect(cellText({ status: 'pass', exitCode: 0, baseline: { drift: false } })).toBe('PASS');
});

const HINT = 'Run tagreeve suite --help for the options.';
const oldRuns = { 'runs/run_old.jsonl': '' };
const todayFolders = (): string[] => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const at = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return [at(new Date(Date.now() - 60_000)), at(new Date())];
};

test('main prints a suite usage error with the suite help hint and exits 2', async () => {
  const cases: [string[], Record<string, string>, string][] = [
    [['suite'], { 'tagreeve/scenarios/a.yml': VALID }, 'suite needs a site'],
    [['suite', '--site', 'https://x.example.com'], {}, 'suite needs a scenario folder'],
    [['suite', '--allow-test-payment', 'localhost'], { 'tagreeve/scenarios/a.yml': VALID }, '--allow-test-payment needs --site or --stores'],
  ];
  for (const [argv, files, message] of cases) {
    await inProject(files, async () => {
      const c = capture();
      expect(await main(argv, c.io)).toBe(2);
      expect(c.err()).toContain(message);
      expect(c.err()).toContain(HINT);
    });
  }
});

test('without --out the suite folder is tagreeve/runs/<date>/suite_<id>/ and the notice names it once', async () => {
  await inProject({ 'tagreeve/scenarios/a.yml': VALID, ...oldRuns }, async (root) => {
    const c = capture();
    expect(await suiteCommand(bare({ out: undefined, site: 'https://x.example.com' }), c.io, recorder())).toBe(0);
    const [folder] = await readdir(join(root, 'tagreeve', 'runs'));
    expect(todayFolders()).toContain(folder);
    const inside = await readdir(join(root, 'tagreeve', 'runs', folder!));
    expect(inside).toHaveLength(1);
    expect(inside[0]).toMatch(/^suite_/);
    const notice = c.err().split('\n').filter((l) => l.includes('holds older records'));
    expect(notice).toHaveLength(1);
    expect(notice[0]).toContain(`records now go to ${join('tagreeve', 'runs', folder!)}/.`);
    expect(notice[0]).not.toContain('<date>');
  });
});

test('--out gives no notice, and a refused test payment prints no notice', async () => {
  await inProject({ 'tagreeve/scenarios/a.yml': VALID, ...oldRuns }, async (root) => {
    const c = capture();
    expect(await suiteCommand(bare({ out: join(root, 'o'), site: 'https://x.example.com' }), c.io, recorder())).toBe(0);
    expect(await readdir(join(root, 'o'))).toHaveLength(1);
    expect(c.err()).not.toContain('holds older records');
  });
  const files = { 'tagreeve/scenarios/pay.yml': PAYMENT, 'tagreeve/stores.json': STORES, ...oldRuns };
  await inProject(files, async () => {
    const c = capture();
    const refused = bare({ out: undefined, stores: 'tagreeve/stores.json', withTestPayment: true, allowTestPayment: 'localhots' });
    expect(await usageMessage(suiteCommand(refused, c.io, recorder()))).toContain('--allow-test-payment localhots: no store');
    expect(c.err()).not.toContain('holds older records');
  });
});

test('a --stores cell record holds the store name and the site origin, and no store path, query or var values', async () => {
  const { dir, out } = await workDir({ 'a.yml': DECLARED });
  const stores = await storesFile(dir, [{ name: 'se', site: 'https://shop.example.se/private/path?token=abc', vars: { size: 'pw-secret-value' } }]);
  const written: string[] = [];
  const run = async (spec: RunSpec): Promise<RunOutcome> => {
    expect(spec.site).toContain('token=abc');
    expect(spec.site).toContain('/private/path');
    expect(JSON.stringify(spec.parsed)).toContain('pw-secret-value');
    await mkdir(out, { recursive: true });
    const path = join(out, `raw-${written.length}.jsonl`);
    await writeFile(path, `${JSON.stringify({ type: 'run', id: 'run_1', scenario: spec.scenarioName, site: spec.site })}\n`);
    written.push(await readFile(await labelRecord(path, spec), 'utf8'));
    return pass;
  };
  expect(await suiteCommand(args(dir, out, { site: undefined, stores }), capture().io, { run })).toBe(0);
  const runLine = JSON.parse(written[0]!.split('\n')[0]!) as Record<string, unknown>;
  expect(runLine.store).toBe('se');
  expect(runLine.site).toBe('https://shop.example.se');
  for (const leak of ['token=abc', 'private', 'pw-secret-value']) expect(written[0]).not.toContain(leak);
});

test('suite --baseline with a missing scenario folder hints that the folder was read as the baseline folder', async () => {
  await inProject({}, async () => {
    const c = capture();
    const message = await usageMessage(suiteCommand(bare({ site: 'https://x.example.com', baseline: 'e2e/baseline' }), c.io, recorder()));
    expect(message).toContain('suite needs a scenario folder');
    expect(message).toContain('"e2e/baseline" was read as the baseline folder');
  });
});

test('an invalid baseline file gets the fix hint and a missing one the save hint', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'a.json'), '{bad');
  const c = capture();
  expect(await suiteCommand(args(dir, out, { baseline: folder }), c.io, recorder())).toBe(2);
  expect(c.err()).toContain('is not valid JSON');
  expect(c.err()).toContain('Fix an invalid file');
  expect(c.err()).toContain(join(folder, 'b.json'));
  expect(c.err()).toContain('Save missing files');
});

test('a baseline path that holds ENOENT does not turn an invalid file into a missing one', async () => {
  const { dir, out } = await workDir({ 'ENOENT.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'ENOENT.json'), '{bad');
  const c = capture();
  expect(await suiteCommand(args(dir, out, { baseline: folder }), c.io, recorder())).toBe(2);
  expect(c.err()).toContain('is not valid JSON');
  expect(c.err()).not.toContain('Baseline files missing');
  expect(c.err()).toContain('Fix an invalid file');
  expect(c.err()).not.toContain('Save missing files');
});

test('two cells that map to one baseline file name exit 2 and name both cells', async () => {
  const { dir, out } = await workDir({ 'a.workspace.yml': VALID, 'a.yml': VALID });
  const folder = join(dir, '..', 'baselines');
  await saveBaseline(folder, 'a.workspace.json', ['page_view']);
  const rec = recorder();
  const c = capture();
  const message = await usageMessage(suiteCommand(args(dir, out, { baseline: folder, variants: [{ name: 'published' }, { name: 'workspace' }] }), c.io, rec));
  expect(rec.specs).toHaveLength(0);
  expect(message).toContain('a.workspace (published)');
  expect(message).toContain('a (workspace)');
  expect(message).toContain('a.workspace.json');
});

test('a saved drifting baseline changes nothing without --baseline', async () => {
  await inProject({ 'tagreeve/scenarios/a.yml': VALID }, async (root) => {
    await saveBaseline(join(root, 'tagreeve/baselines'), 'a.json', ['page_view']);
    const rec = recorder(async (spec) => ({ code: 0, summary: pass.summary, path: await cellRecord(spec.out, spec.scenarioName, ['page_view', 'add_to_cart']) }));
    expect(await suiteCommand(bare({ site: 'https://shop.example.com', out: join(root, 'out') }), capture().io, rec)).toBe(0);
    expect(await suiteCommand(bare({ site: 'https://shop.example.com', baselineDefault: true, out: join(root, 'out2') }), capture().io, rec)).toBe(1);
  });
});

test('formatSuiteTable prints one line for each vendor of the consent matrix, after the table', () => {
  const cell = (consent: string) => ({ scenario: 'a', variant: 'published', labels: { consent }, status: 'pass' as const, exitCode: 0 as const });
  const states = (accept: number, reject: number, none: number, withdraw: number) => ({
    accept: { hits: accept, events: [], fields: [], ids: [] },
    reject: { hits: reject, events: [], fields: [], ids: [] },
    none: { hits: none, events: [], fields: [], ids: [] },
    withdraw: { hits: withdraw, events: [], fields: [], ids: [] },
  });
  const manifest: SuiteManifest = {
    suiteSchemaVersion: 3,
    id: 'suite_X',
    startedAt: 0,
    site: 'https://shop.example.com',
    stores: [],
    variants: ['published'],
    consent: [...STATES],
    cells: STATES.map(cell),
    consentMatrix: [{ scenario: 'a', vendors: [{ vendor: 'ga4', states: states(12, 3, 0, 2), notInAccept: { reject: { events: [], fields: ['x', 'y'] } } }], vendorsNotInAccept: {} }],
    diffs: [],
    exitCode: 0,
  };
  const lines = formatSuiteTable(manifest, 'runs/suite_X').split('\n');
  const at = lines.indexOf('ga4: accept 12 hits; reject 3 hits, 2 fields not in accept; none 0; withdraw 2 hits');
  expect(lines[0]).toMatch(/^scenario/);
  expect(at).toBeGreaterThan(0);
});

async function consentRun(extra: Partial<SuiteArgs>) {
  const { dir, out } = await workDir({ 'a.yml': consentScenario() });
  const rec = recorder(async (spec) => {
    const path = await cellRecord(await tempDir('pw-cell-'), spec.scenarioName, ['page_view']);
    const { readRun } = await import('@tagreeve/core');
    expect((await readRun(path)).hits.some((h) => h.vendor === 'ga4')).toBe(true);
    return { code: 0, summary: pass.summary, path };
  });
  const c = capture();
  expect(await suiteCommand(args(dir, out, extra), c.io, rec)).toBe(0);
  return { c, text: await readFile(join(out, (await readdir(out))[0]!, 'suite.json'), 'utf8') };
}

test('a suite without --consent writes no consentMatrix and prints no vendor line', async () => {
  const { c, text } = await consentRun({});
  expect(JSON.parse(text)).not.toHaveProperty('consentMatrix');
  expect(c.out()).not.toMatch(/^\S+: accept \d/m);
});

test('a suite with --consent writes consentMatrix and prints a ga4 vendor line', async () => {
  const { c, text } = await consentRun({ consent: ['accept', 'reject'] });
  const manifest = JSON.parse(text) as SuiteManifest;
  expect(manifest.consentMatrix).toHaveLength(1);
  expect(c.out()).toMatch(/^ga4: accept \d/m);
});

test('a consent suite with two stores has one consentMatrix entry for each store, counting its own hits', async () => {
  const { dir, out } = await workDir({ 'a.yml': consentScenario() });
  const stores = await storesFile(dir, [{ name: 'se', site: 'https://shop.example.se' }, { name: 'de', site: 'https://shop.example.de' }]);
  const rec = recorder(async (spec) => ({
    code: 0,
    summary: pass.summary,
    path: await cellRecord(await tempDir('pw-cell-'), spec.scenarioName, spec.store === 'de' ? ['page_view', 'add_to_cart'] : ['page_view']),
  }));
  expect(await suiteCommand(args(dir, out, { site: undefined, stores, consent: ['accept', 'reject'] }), capture().io, rec)).toBe(0);
  const matrix = (await manifestOf(out)).consentMatrix!;
  expect(matrix.map((e) => [e.scenario, e.store])).toEqual([['a', 'se'], ['a', 'de']]);
  const ga4 = (store: string) => matrix.find((e) => e.store === store)!.vendors.find((v) => v.vendor === 'ga4')!;
  expect([ga4('se').states.accept!.hits, ga4('se').states.reject!.hits]).toEqual([1, 1]);
  expect([ga4('de').states.accept!.hits, ga4('de').states.reject!.hits]).toEqual([2, 2]);
  expect(ga4('de').states.accept!.events).toContain('add_to_cart');
});

test('report refuses a malformed consentMatrix as a bad manifest, and reads a good one', async () => {
  const folder = await tempDir('pw-suite-matrix-');
  const base = {
    suiteSchemaVersion: 3,
    id: 'suite_X',
    startedAt: 0,
    site: 'https://shop.example.com',
    stores: [],
    variants: ['published'],
    consent: ['accept', 'reject'],
    cells: ['accept', 'reject'].map((consent) => ({ scenario: 'a', variant: 'published', labels: { consent }, status: 'pass', exitCode: 0 })),
    diffs: [],
    exitCode: 0,
  };
  const html = join(folder, 'a.html');
  const report = async (consentMatrix: unknown) => {
    await writeFile(join(folder, 'suite.json'), JSON.stringify({ ...base, consentMatrix }));
    const c = capture();
    return { code: await main(['report', folder, '--html', html], c.io), err: c.err() };
  };
  const bad = await report('not a list');
  expect(bad.code).toBe(2);
  expect(bad.err).toContain('is not a suite manifest');
  const good = await report([{ scenario: 'a', vendors: [], vendorsNotInAccept: {} }]);
  expect(good.code).toBe(0);
  await expect(readFile(html, 'utf8')).resolves.toContain('Consent audit');
});

test('a consent suite keeps spaced event names apart and stores no value from a spaced name', async () => {
  const { dir, out } = await workDir({ 'a.yml': consentScenario() });
  const phone = '4512 3456 78';
  const hash = 'd41d8cd9 8f00b204 e9800998 ecf8427e';
  const rec = recorder(async (spec) => {
    const root = await tempDir('pw-cell-');
    const events = spec.consentCell === 'reject' ? ['page_view', 'Add To Wishlist', phone, hash] : ['page_view', 'Start Trial'];
    const path = join(root, `${spec.consentCell}.jsonl`);
    await rename(await cellRecord(root, spec.scenarioName, events), path);
    const { readRun } = await import('@tagreeve/core');
    const names = (await readRun(path)).hits.map((h) => h.event);
    if (spec.consentCell === 'reject') expect(names).toEqual(expect.arrayContaining([phone, hash]));
    return { code: 0, summary: pass.summary, path };
  });
  const c = capture();
  expect(await suiteCommand(args(dir, out, { consent: ['accept', 'reject'] }), c.io, rec)).toBe(0);
  const text = await readFile(join(out, (await readdir(out))[0]!, 'suite.json'), 'utf8');
  const ga4 = (JSON.parse(text) as SuiteManifest).consentMatrix![0]!.vendors.find((v) => v.vendor === 'ga4')!;
  expect(ga4.notInAccept.reject!.events).toContain('Add To Wishlist');
  expect(ga4.notInAccept.reject!.events).not.toContain('Start Trial');
  for (const v of ['4512 3456 78', '4512345678', 'd41d8cd9 8f00b204', 'd41d8cd98f00b204']) expect(text).not.toContain(v);
});

async function pausedSuite(files: Record<string, string>, extra: Partial<SuiteArgs>) {
  const { dir, out } = await workDir(files);
  const events: string[] = [];
  const c = capture();
  const code = await suiteCommand(args(dir, out, extra), c.io, {
    run: async (spec) => {
      events.push(`run:${spec.scenarioName}`);
      return pass;
    },
    sleep: async (ms) => void events.push(`sleep:${ms}`),
  });
  return { code, events, c };
}

test('--pause waits before the second and third cell, with a stderr line each', async () => {
  const r = await pausedSuite({ 'a.yml': VALID, 'b.yml': VALID, 'c.yml': VALID }, { pause: { ms: 30_000, text: '30s' } });
  expect(r.code).toBe(0);
  expect(r.events).toEqual(['run:a', 'sleep:30000', 'run:b', 'sleep:30000', 'run:c']);
  expect(r.c.err()).toContain('Pausing 30s before b published.\n');
  expect(r.c.err()).toContain('Pausing 30s before c published.\n');
  expect(r.c.out()).not.toContain('Pausing');
});

test('--pause: a skipped handoff cell does not wait', async () => {
  const r = await pausedSuite({ 'a.yml': VALID, 'b.yml': VALID, 'h.yml': HANDOFF }, { pause: { ms: 1000, text: '1s' } });
  expect(r.events).toEqual(['run:a', 'sleep:1000', 'run:b']);
});

test('--pause: a skipped first cell leaves the first cell that runs without a wait', async () => {
  const r = await pausedSuite({ 'a.yml': PAYMENT, 'b.yml': VALID, 'c.yml': VALID }, { pause: { ms: 1000, text: '1s' } });
  expect(r.events).toEqual(['run:b', 'sleep:1000', 'run:c']);
});

test('without --pause nothing waits', async () => {
  const r = await pausedSuite({ 'a.yml': VALID, 'b.yml': VALID }, {});
  expect(r.events).toEqual(['run:a', 'run:b']);
  expect(r.c.err()).not.toContain('Pausing');
});

test('--pause with the default sleep really waits', async () => {
  const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
  const times: number[] = [];
  await suiteCommand(args(dir, out, { pause: { ms: 50, text: '50ms' } }), capture().io, {
    run: async () => {
      times.push(performance.now());
      return pass;
    },
  });
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(45);
});

test('suite.json does not record the pause', async () => {
  const manifest = async (extra: Partial<SuiteArgs>) => {
    const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
    const sleeps: number[] = [];
    await suiteCommand(args(dir, out, extra), capture().io, { run: async () => pass, sleep: async (ms) => void sleeps.push(ms) });
    const [name] = await readdir(out);
    const rest = JSON.parse(await readFile(join(out, name!, 'suite.json'), 'utf8'));
    delete rest.id;
    delete rest.startedAt;
    return { sleeps, rest };
  };
  const paused = await manifest({ pause: { ms: 30_000, text: '30s' } });
  const plain = await manifest({});
  expect(paused.sleeps).toEqual([30_000]);
  expect(JSON.stringify(paused.rest)).not.toMatch(/pause/i);
  expect(paused.rest.suiteSchemaVersion).toBe(3);
  expect(paused.rest).toEqual(plain.rest);
});

describe('suite --baseline frame moves', () => {
  const state = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied' };
  const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}_${i + 1}`);

  async function frameRecord(root: string, name: string): Promise<string> {
    const runId = newId('run');
    const run = { type: 'run', id: runId, recordSchemaVersion: 5, scenario: name, site: 'https://shop.example.com', startedAt: 0, variant: 'published' };
    const epoch = (label: string, startT: number, endT: number | null) => ({ type: 'consentEpoch', id: newId('consentEpoch'), runId, startT, endT, source: 'test', label, state });
    const push = (event: string, t: number, frame?: { main: boolean; n: number }) => ({
      type: 'dataLayerEvent', id: newId('dataLayerEvent'), runId, stepId: null, t, event, gtmUniqueEventId: null, args: [{ event }], isConsentCommand: false, ...(frame ? { frame } : {}),
    });
    const pushes = [
      ...names('ev_main', 19).map((e, i) => push(e, i, { main: true, n: 0 })),
      ...names('ev_unknown', 2).map((e, i) => push(e, 30 + i)),
      push('purchase', 150, { main: true, n: 0 }),
      push('view_item', 40, { main: true, n: 0 }),
    ];
    const path = join(root, `${name}.jsonl`);
    await writeFile(path, [run, epoch('undecided', 0, 100), epoch('granted', 100, null), ...pushes].map((r) => JSON.stringify(r)).join('\n') + '\n');
    return path;
  }

  const group = (event: string, epoch: string, frame: string, paths = ['event']) => ({ epoch, event, kind: 'object', frame, paths: paths.map((path) => ({ path, types: ['string'] })) });

  async function runFrameSuite(json: boolean) {
    const { dir, out } = await workDir({ 'a.yml': VALID });
    const folder = join(dir, '..', 'baselines');
    const record = await frameRecord(await tempDir('pw-frame-rec-'), 'a');
    const baseline = buildBaseline(await readRun(record), false);
    baseline.dataLayer = [
      ...names('ev_main', 19).map((e) => group(e, 'undecided', 'embedded')),
      ...names('ev_unknown', 2).map((e) => group(e, 'undecided', 'main')),
      group('purchase', 'undecided', 'main'),
      group('view_item', 'undecided', 'main', ['event', 'extra']),
    ] as never;
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'a.json'), JSON.stringify(baseline));
    const rec = recorder(async (spec) => ({ ...pass, path: await frameRecord(spec.out, spec.scenarioName) }));
    const c = capture();
    const code = await suiteCommand(args(dir, out, { baseline: folder, json }), c.io, rec);
    const manifest = JSON.parse(await readFile(join(out, (await readdir(out))[0]!, 'suite.json'), 'utf8')) as SuiteManifest;
    return { code, c, manifest };
  }

  test('the frame moves of a cell are counted in one line in text and --json', async () => {
    const json = await runFrameSuite(true);
    const text = await runFrameSuite(false);
    const warningLines = (c: ReturnType<typeof capture>) => c.err().split('\n').filter((l) => l.startsWith('Warning: '));

    expect(warningLines(json.c)).toEqual(warningLines(text.c));

    const warnings = warningLines(text.c);
    const folded = warnings.filter((l) => l.startsWith('Warning: a published: dataLayer events moved frame: '));
    expect(folded).toHaveLength(1);
    expect(folded[0]).toContain('19 from embedded to main');
    expect(folded[0]).toContain('2 from main to unknown');
    expect(folded[0]).not.toContain('ev_');
    expect(warnings.filter((l) => l.includes('dataLayer moved event purchase from epoch undecided to granted [frame main]'))).toHaveLength(1);
    expect(warnings.filter((l) => l.includes('dataLayer paths changed'))).toHaveLength(1);
    expect(warnings.some((l) => l.includes('dataLayer removed event') || l.includes('dataLayer new event') || /moved event .* from frame/.test(l))).toBe(false);

    expect(text.code).toBe(json.code);
    expect(text.manifest.suiteSchemaVersion).toBe(3);
    expect(text.manifest.cells[0]!.baseline).toEqual(json.manifest.cells[0]!.baseline);
    expect(text.manifest.cells[0]!.status).toBe(json.manifest.cells[0]!.status);
  });
});

describe('vendorHostBlocked warning', () => {
  const DETAIL = 'blocked.localhost (fixture-vendor): 1 request failed with net::ERR_CONNECTION_REFUSED. A DNS or ad-block filter on this machine may block it.';
  const withFlag = (kind: string): RunOutcome => ({ code: 0, summary: { ok: true, pass: true, flags: [{ kind, detail: DETAIL }] } as unknown as RunOutcome['summary'] });

  test('a cell with the flag prints a warning and keeps its status and the exit code', async () => {
    const { dir, out } = await workDir({ 'a.yml': VALID });
    const c = capture();
    const code = await suiteCommand(args(dir, out, { json: true }), c.io, { run: async () => withFlag('vendorHostBlocked') });
    expect(code).toBe(0);
    expect(c.err()).toContain(`Warning: a published: ${DETAIL}\n`);
    const manifest = JSON.parse(c.out()) as SuiteManifest;
    expect(manifest.cells[0]).toMatchObject({ status: 'pass', exitCode: 0 });
  });

  test('another flag kind prints no such line', async () => {
    const outcome = withFlag('unknownDestination');
    expect(outcome.summary!.flags[0]!.kind).toBe('unknownDestination');
    const { dir, out } = await workDir({ 'a.yml': VALID });
    const c = capture();
    await suiteCommand(args(dir, out), c.io, { run: async () => outcome });
    expect(c.err()).not.toContain('Warning: a published: blocked.localhost');
  });
});

describe('undecodedPayload warning', () => {
  const DETAIL = 'shop.example/path/t: 3 request(s) with an encoded payload in "d" matched no decoder, so stub mode did not stub them. A tracker list entry for this path stubs them, and every other request to the path or under it (--tracker-list).';
  const withFlag = (kind: string): RunOutcome => ({ code: 0, summary: { ok: true, pass: true, flags: [{ kind, detail: DETAIL }] } as unknown as RunOutcome['summary'] });

  test('a cell with the flag prints one warning and keeps its status and the exit code', async () => {
    const { dir, out } = await workDir({ 'a.yml': VALID });
    const c = capture();
    const code = await suiteCommand(args(dir, out, { json: true }), c.io, { run: async () => withFlag('undecodedPayload') });
    expect(code).toBe(0);
    expect(c.err().split(`Warning: a published: ${DETAIL}\n`)).toHaveLength(2);
    const manifest = JSON.parse(c.out()) as SuiteManifest;
    expect(manifest.cells[0]).toMatchObject({ status: 'pass', exitCode: 0 });
  });

  test('another flag kind with the same detail prints no such line', async () => {
    const outcome = withFlag('unknownDestination');
    expect(outcome.summary!.flags[0]).toEqual({ kind: 'unknownDestination', detail: DETAIL });
    const { dir, out } = await workDir({ 'a.yml': VALID });
    const c = capture();
    await suiteCommand(args(dir, out), c.io, { run: async () => outcome });
    expect(c.err()).not.toContain('Warning: a published: shop.example');
  });
});

test('suite --baseline prints count changes after a semicolon, as not drift', async () => {
  const { c, manifest } = await runDriftSuite({ b: ['page_view', 'view_item', 'begin_checkout'] }, { b: ['page_view', 'page_view', 'view_item', 'view_item', 'add_to_cart'] });
  expect(cellOf(manifest, 'b').baseline).toMatchObject({ drift: true, added: 1, removed: 1, countChanges: 2 });
  expect(c.out()).toContain('  b published: b.json: 1 added, 1 removed; 2 count changes, not drift');
});

test('suite --baseline says 1 count change, and leaves the part out at 0', async () => {
  const one = await runDriftSuite({ b: ['page_view', 'view_item', 'begin_checkout'] }, { b: ['page_view', 'page_view', 'view_item', 'add_to_cart'] });
  expect(cellOf(one.manifest, 'b').baseline).toMatchObject({ drift: true, added: 1, removed: 1, countChanges: 1 });
  expect(one.c.out()).toContain('  b published: b.json: 1 added, 1 removed; 1 count change, not drift');
  const none = await runDriftSuite({ b: ['page_view', 'view_item', 'begin_checkout'] }, { b: ['page_view', 'view_item', 'add_to_cart'] });
  expect(cellOf(none.manifest, 'b').baseline).toMatchObject({ drift: true, added: 1, removed: 1, countChanges: 0 });
  expect(none.c.out().split('\n')).toContain('  b published: b.json: 1 added, 1 removed');
});

describe('serverContainerWarning', () => {
  const TEXT = 'No request reached the server container. No request to serverHosts (old.shop.example) was routed to it. Check that the site still sends to that host.';
  const passing: RunOutcome = { code: 0, summary: { ok: true, pass: true, flags: [] } as unknown as RunOutcome['summary'] };
  const withWarning: RunOutcome = { ...passing, serverContainerWarning: TEXT };

  test.each([false, true])('prints the warning on stderr and changes no stdout (json %s)', async (json) => {
    const { dir, out } = await workDir({ 'a.yml': VALID });
    const plain = capture();
    expect(passing).not.toHaveProperty('serverContainerWarning');
    await suiteCommand(args(dir, out, { json }), plain.io, { run: async () => passing });
    expect(plain.err()).not.toContain('No request reached');
    const c = capture();
    const code = await suiteCommand(args(dir, out, { json }), c.io, { run: async () => withWarning });
    expect(code).toBe(0);
    expect(c.err()).toContain(`Warning: a published: ${TEXT}\n`);
    expect(c.out()).not.toContain('No request reached');
    if (json) {
      const manifest = JSON.parse(c.out()) as SuiteManifest;
      const base = JSON.parse(plain.out()) as SuiteManifest;
      expect(manifest.cells.map((cell) => ({ ...cell, runId: undefined, path: undefined }))).toEqual(base.cells.map((cell) => ({ ...cell, runId: undefined, path: undefined })));
    }
  });
});

describe('--server-container with a bare serverHosts entry that is a site host', () => {
  const BARE = 'start: /\noptions:\n  network: server\n  serverHosts: [shop.example.com]\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';
  const PREFIXED = BARE.replace('[shop.example.com]', '[shop.example.com/path]');
  const MESSAGE = 'options.serverHosts lists the site host shop.example.com without a path.';

  test('a store whose host equals the entry refuses the suite and no cell runs', async () => {
    const { dir, out } = await workDir({ 'a.yml': BARE });
    const stores = await storesFile(dir, [
      { name: 'one', site: 'https://one.example.com' },
      { name: 'two', site: 'https://shop.example.com' },
    ]);
    expect(new URL('https://one.example.com').hostname).not.toBe('shop.example.com');
    expect(new URL('https://shop.example.com').hostname).toBe('shop.example.com');
    const fake = recorder();
    const c = capture();
    expect(await suiteCommand(args(dir, out, { site: undefined, stores, serverContainer: true }), c.io, fake)).toBe(2);
    expect(fake.specs).toEqual([]);
    expect(c.err()).toContain(MESSAGE);
  });

  test('--site with the entry host refuses the same way', async () => {
    const { dir, out } = await workDir({ 'a.yml': BARE });
    const fake = recorder();
    const c = capture();
    const site = 'https://shop.example.com/some/path?token=abc';
    expect(site).toContain('token=abc');
    expect(await suiteCommand(args(dir, out, { site, serverContainer: true }), c.io, fake)).toBe(2);
    expect(fake.specs).toEqual([]);
    expect(c.err()).toContain(MESSAGE);
    expect(c.err()).not.toContain('token=abc');
  });

  test('a prefixed entry is not refused, and the same scenario without --server-container runs', async () => {
    const { dir, out } = await workDir({ 'a.yml': PREFIXED });
    const c = capture();
    const saved = process.env.TAGREEVE_SERVER_CONTAINER_CONFIG;
    delete process.env.TAGREEVE_SERVER_CONTAINER_CONFIG;
    try {
      await suiteCommand(args(dir, out, { site: 'https://shop.example.com', serverContainer: true }), c.io, recorder());
    } finally {
      if (saved === undefined) delete process.env.TAGREEVE_SERVER_CONTAINER_CONFIG;
      else process.env.TAGREEVE_SERVER_CONTAINER_CONFIG = saved;
    }
    expect(c.err()).not.toContain(MESSAGE);
    expect(c.err()).not.toContain('is not a valid scenario');
    expect(c.err()).toContain('--server-container needs the container config');
    const bare = await workDir({ 'a.yml': BARE });
    const fake = recorder();
    expect(await suiteCommand(args(bare.dir, bare.out, { site: 'https://shop.example.com' }), capture().io, fake)).toBe(0);
    expect(fake.specs).toHaveLength(1);
  });
});

describe('network warnings in a suite', () => {
  const PLAIN = 'Warning: server mode. Requests to sgtm.example.com reach the network.\n';
  const CONTAINER =
    'Warning: server mode. Of the requests to sgtm.example.com, library loads and script, stylesheet, font and document loads reach the network. The other requests go to the local container.\n';
  const LIVE = 'Warning: live mode. Hits reach real vendor accounts.\n';
  const FAKE_CONFIG = Buffer.from('id=GTM-PWTEST1&env=1&auth=pw-fixture-auth').toString('base64');
  const tail = 'steps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';
  const hosted = (host: string, head = 'start: /\n') => `${head}options:\n  network: server\n  serverHosts: [${host}]\n${tail}`;
  const SERVER = hosted('sgtm.example.com');

  function inputIsServerMode(text: string, host: string, serverContainer?: boolean) {
    const parsed = parseScenario(text);
    expect(parsed.options.network).toBe('server');
    expect(parsed.options.serverHosts).toContain(host);
    const separate: string[] = [];
    warnNetwork({ network: undefined, serverContainer }, parsed, { stdout: () => undefined, stderr: (t) => separate.push(t) });
    expect(separate.join('')).toContain('Warning: server mode');
  }

  /** A run that calls the hook it is given, as the recording would. */
  function hooked() {
    const specs: RunSpec[] = [];
    const atHook: string[] = [];
    return {
      specs,
      atHook,
      make: (c: ReturnType<typeof capture>) => async (spec: RunSpec, _io: unknown, hook?: () => void): Promise<RunOutcome> => {
        specs.push(spec);
        hook?.();
        atHook.push(c.err());
        return pass;
      },
    };
  }

  async function refused(files: Record<string, string>, extra: Partial<SuiteArgs>, env: Record<string, string | undefined> = {}) {
    const { dir, out } = await workDir(files);
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
    const fake = recorder();
    const c = capture();
    try {
      const result = await suiteCommand(args(dir, out, extra), c.io, fake).then(
        (code) => ({ code, error: undefined as unknown }),
        (error: unknown) => ({ code: undefined, error }),
      );
      expect(fake.specs).toEqual([]);
      expect(c.err()).not.toContain('Warning: server mode');
      return { ...result, err: c.err(), dir, out };
    } finally {
      vi.unstubAllEnvs();
    }
  }

  test('a store whose host a bare entry matches is refused with --server-container and no warning', async () => {
    const text = hosted('shop.example');
    inputIsServerMode(text, 'shop.example', true);
    const { dir, out } = await workDir({ 'a.yml': text });
    const stores = await storesFile(dir, [{ name: 'se', site: 'https://shop.example' }]);
    const fake = recorder();
    const c = capture();
    expect(await suiteCommand(args(dir, out, { site: undefined, stores, serverContainer: true }), c.io, fake)).toBe(2);
    expect(fake.specs).toEqual([]);
    expect(c.err()).not.toContain('Warning: server mode');
    expect(c.err()).toContain('options.serverHosts lists the site host');
  });

  test('a missing container config is refused with no warning', async () => {
    inputIsServerMode(SERVER, 'sgtm.example.com', true);
    const r = await refused({ 'a.yml': SERVER }, { serverContainer: true }, { TAGREEVE_SERVER_CONTAINER_CONFIG: '', TAGREEVE_TEST_SERVER_CONTAINER_CMD: '' });
    expect(r.code).toBe(2);
    expect(r.err).toContain('--server-container needs the container config');
  });

  test('a missing override file is refused with no warning', async () => {
    inputIsServerMode(SERVER, 'sgtm.example.com');
    const missing = join(await tempDir('pw-suite-'), 'missing-override.json');
    const r = await refused({ 'a.yml': SERVER }, { variants: [{ name: 'published' }, { name: 'ws', file: missing }] });
    expect(r.code).toBe(2);
    expect(r.err).toContain('Cannot read the override file of variant');
  });

  test('a refused test payment gate throws and prints no warning', async () => {
    const text = `start: /\noptions:\n  network: server\n  serverHosts: [sgtm.example.com]\nsteps:\n  - payment: { provider: shopify-bogus, card: "1" }\nexpect:\n  must: []\n  mustNot: []\n`;
    inputIsServerMode(text, 'sgtm.example.com');
    const xdg = await tempDir('pw-suite-xdg-');
    const r = await refused({ 'a.yml': text }, { withTestPayment: true, allowTestPayment: 'shop.example.com', site: 'https://shop.example.com' }, { XDG_CONFIG_HOME: xdg });
    expect(r.code).toBeUndefined();
    expect(r.error).toBeInstanceOf(UsageError);
    expect((r.error as UsageError).message).toContain('test-payment-hosts.json');
  });

  test('a missing baseline file is refused with no warning', async () => {
    inputIsServerMode(SERVER, 'sgtm.example.com');
    const base = await tempDir('pw-suite-');
    const r = await refused({ 'a.yml': SERVER }, { baseline: join(base, 'baselines') });
    expect(r.code).toBe(2);
    expect(r.err).toContain('Baseline files missing:');
  });

  test('a suite whose cells all refuse for a variable cycle prints no warning', async () => {
    const text = hosted('sgtm.example.com', 'start: /{a}\nvars:\n  a: "{b}"\n  b: "{a}"\n');
    inputIsServerMode(text, 'sgtm.example.com');
    const { dir, out } = await workDir({ 'a.yml': text });
    const c = capture();
    expect(await suiteCommand(args(dir, out), c.io, { run: executeRun })).toBe(2);
    expect(c.err()).toContain('Running');
    expect(c.err()).toContain('Break the cycle.');
    expect(c.err()).not.toContain('Warning: server mode');
  });

  test('when the first cell refuses and the second records, the warning prints once, after the second Running line', async () => {
    const text = hosted('sgtm.example.com', 'start: /{a}\nvars:\n  a: x\n  b: y\n');
    inputIsServerMode(text, 'sgtm.example.com');
    const { dir, out } = await workDir({ 'a.yml': text });
    const stores = await storesFile(dir, [
      { name: 's1', site: 'https://s1.example.com', vars: { a: '{b}', b: '{a}' } },
      { name: 's2', site: 'https://s2.example.com' },
    ]);
    const hook = hooked();
    const c = capture();
    const real = hook.make(c);
    const run = (spec: RunSpec, io: Parameters<typeof executeRun>[1], h?: () => void) => (spec.store === 's1' ? executeRun(spec, io, h) : real(spec, io, h));
    expect(await suiteCommand(args(dir, out, { site: undefined, stores }), c.io, { run })).toBe(2);
    const lines = c.err().split('\n').filter((l) => l.startsWith('Running') || l.startsWith('Warning: server mode'));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Running a on s1');
    expect(lines[1]).toContain('Running a on s2');
    expect(lines[2]).toBe(PLAIN.trim());
  });

  test('a started suite prints each warning before the recording of the cell', async () => {
    const run = async (text: string, extra: Partial<SuiteArgs>, env: Record<string, string | undefined>) => {
      const { dir, out } = await workDir({ 'a.yml': text });
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
      const hook = hooked();
      const c = capture();
      try {
        expect(await suiteCommand(args(dir, out, extra), c.io, { run: hook.make(c) })).toBe(0);
      } finally {
        vi.unstubAllEnvs();
      }
      return { hook, err: c.err() };
    };
    const plain = await run(SERVER, {}, {});
    expect(plain.hook.atHook[0]!.split(PLAIN)).toHaveLength(2);
    expect(plain.err.split(PLAIN)).toHaveLength(2);

    const docker = createFakeDocker();
    try {
      const env = { ...docker.env(), TAGREEVE_SERVER_CONTAINER_CONFIG: FAKE_CONFIG, TAGREEVE_TEST_SERVER_CONTAINER_CMD: '' };
      const container = await run(SERVER, { serverContainer: true }, env);
      expect(container.hook.atHook[0]!.split(CONTAINER)).toHaveLength(2);
      expect(container.err.split(CONTAINER)).toHaveLength(2);
      expect(container.err).not.toContain(PLAIN);
    } finally {
      await rm(docker.dir, { recursive: true, force: true });
    }

    const { dir, out } = await workDir({ 'a.yml': VALID, 'b.yml': VALID });
    const hook = hooked();
    const c = capture();
    expect(await suiteCommand(args(dir, out, { network: 'live', variants: [{ name: 'published' }, { name: 'second' }] }), c.io, { run: hook.make(c) })).toBe(0);
    expect(c.err().split(LIVE)).toHaveLength(3);
    expect(hook.atHook[0]!.split(LIVE)).toHaveLength(2);
  });

  test('the warning comes once per scenario, after the Running line of its first recording cell', async () => {
    const { dir, out } = await workDir({ 'a.yml': hosted('sgtm.example.com'), 'b.yml': hosted('sgtm.shop.example') });
    const hook = hooked();
    const c = capture();
    expect(await suiteCommand(args(dir, out, { variants: [{ name: 'published' }, { name: 'second' }] }), c.io, { run: hook.make(c) })).toBe(0);
    const lines = c.err().split('\n').filter((l) => l.startsWith('Running') || l.startsWith('Warning: server mode'));
    expect(lines).toEqual([
      'Running a (published)',
      'Warning: server mode. Requests to sgtm.example.com reach the network.',
      'Running a (second)',
      'Running b (published)',
      'Warning: server mode. Requests to sgtm.shop.example reach the network.',
      'Running b (second)',
    ]);
  });
});
