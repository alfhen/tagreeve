import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFixtureSite, type FixtureSite } from '../fixtures/site/src/index.ts';
import { afterAll, beforeAll, expect, test } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'dist/cli.js');

interface Cell {
  scenario: string;
  variant: string;
  labels: Record<string, string>;
  status: { a: string; b: string };
  results: { expectation: string; a: string; b: string }[];
  diff: { removed: { key: { vendor: string; event: string } }[]; added: unknown[] } | null;
}

interface SuiteDiff {
  a: string;
  b: string;
  cells: Cell[];
  onlyA: { scenario: string }[];
  onlyB: { scenario: string }[];
}

let site: FixtureSite;
let work: string;
let a: string;
let b: string;
let json: SuiteDiff;
let text: string;

function node(args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [cli, ...args], { cwd: root, env: process.env }, (error, stdout, stderr) => {
      resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr });
    });
  });
}

async function runSuite(name: string): Promise<string> {
  const out = join(work, `${name}-runs`);
  await node(['suite', join(root, `e2e/suites/diff-${name}`), '--site', site.url, '--out', out]);
  const [dir] = await readdir(out);
  return join(out, dir!);
}

beforeAll(async () => {
  site = await startFixtureSite();
  const parent = join(root, 'test-results');
  await mkdir(parent, { recursive: true });
  work = await mkdtemp(join(parent, 'suite-diff-'));
  a = await runSuite('a');
  b = await runSuite('b');
  const r = await node(['diff', a, b, '--json']);
  expect(r.code, r.stderr).toBe(0);
  json = JSON.parse(r.stdout) as SuiteDiff;
  text = (await node(['diff', a, b])).stdout;
}, 300_000);

afterAll(async () => {
  await site?.close();
  if (work) await rm(work, { recursive: true, force: true });
});

const cell = (name: string) => json.cells.find((c) => c.scenario === name)!;

test('the cell that lost a GA4 hit shows the removed hit and the rule that turned from pass to fail', () => {
  const cart = cell('cart');
  expect(cart.status).toEqual({ a: 'pass', b: 'fail' });
  const rule = 'must: {"vendor":"ga4","event":"add_to_cart"}';
  expect(cart.results).toEqual([{ expectation: rule, a: 'pass', b: 'fail' }]);
  expect(cart.diff!.removed.map((h) => `${h.key.vendor} ${h.key.event}`)).toEqual(['ga4 add_to_cart']);
  expect(text).toContain('cart (');
  expect(text).toContain('status: pass -> fail');
  expect(text).toContain(`${rule}: pass -> fail`);
  expect(text).toMatch(/removed.*hit_/);
});

test('the other cell shows no differences, and the last line counts the cells', () => {
  const steady = cell('steady');
  expect(steady.results).toEqual([]);
  expect(steady.status).toEqual({ a: 'pass', b: 'pass' });
  expect(text).not.toContain('steady (');
  expect(text.trimEnd().split('\n').at(-1)).toBe('1 cell changed, 1 not changed, 1 on one side only');
});

test('each cell diff in --json deep-equals diff --json of the same two records', async () => {
  const recordOf = async (dir: string, scenario: string) => {
    const manifest = JSON.parse(await readFile(join(dir, 'suite.json'), 'utf8')) as { cells: { scenario: string; record: string }[] };
    return join(dir, manifest.cells.find((c) => c.scenario === scenario)!.record);
  };
  for (const scenario of ['cart', 'steady']) {
    const single = await node(['diff', await recordOf(a, scenario), await recordOf(b, scenario), '--json']);
    expect(cell(scenario).diff).toEqual(JSON.parse(single.stdout));
  }
});

test('a cell only in b is in onlyB', () => {
  expect(json.onlyB.map((c) => c.scenario)).toEqual(['extra']);
  expect(json.onlyA).toEqual([]);
});

test('an error cell with no record lists its status only', async () => {
  const broken = join(work, 'broken');
  await cp(b, broken, { recursive: true });
  const path = join(broken, 'suite.json');
  const manifest = JSON.parse(await readFile(path, 'utf8')) as { cells: { scenario: string; status: string; exitCode: number; record?: string }[] };
  const steady = manifest.cells.find((c) => c.scenario === 'steady')!;
  Object.assign(steady, { status: 'error', exitCode: 2 });
  delete steady.record;
  await writeFile(path, JSON.stringify(manifest));
  const r = await node(['diff', a, broken, '--json']);
  expect(r.code, r.stderr).toBe(0);
  const result = JSON.parse(r.stdout) as SuiteDiff;
  const c = result.cells.find((x) => x.scenario === 'steady')!;
  expect(c.status).toEqual({ a: 'pass', b: 'error' });
  expect(c.results).toEqual([]);
  expect(c.diff).toBeNull();
});

test('a folder and a file together exit 2 with a usage message', async () => {
  const files = (await readdir(a)).filter((f) => f.endsWith('.jsonl'));
  const r = await node(['diff', a, join(a, files[0]!)]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain('not one of each');
  expect(r.stderr).toContain('tagreeve diff --help');
});
