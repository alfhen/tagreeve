import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFixtureSite, type FixtureSite } from '../fixtures/site/src/index.ts';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { escapeHtml } from '../packages/cli/src/report/render.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'dist/cli.js');

let site: FixtureSite;
let work: string;

function node(args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [cli, ...args], { cwd: work, env: process.env }, (error, stdout, stderr) => {
      resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr });
    });
  });
}

beforeAll(async () => {
  site = await startFixtureSite();
  const parent = join(root, 'test-results');
  await mkdir(parent, { recursive: true });
  work = await mkdtemp(join(parent, 'suite-baseline-keys-'));
});

afterAll(async () => {
  await site?.close();
  if (work) await rm(work, { recursive: true, force: true });
});

test('a suite on the plain GTM shop lists the drifted key under Baseline drift, in suite.json and in the report', async () => {
  const scenarios = join(work, 'scenarios');
  await mkdir(scenarios);
  await writeFile(
    join(scenarios, 'plain-keys.yml'),
    'start: /plain/product\noptions:\n  seed: 1\n  allowUnknownDestination: true\nsteps:\n  - consent: accept\n  - wait: 3s\nexpect:\n  must: []\n  mustNot: []\n',
  );
  const first = join(work, 'first');
  const suite = await node(['suite', scenarios, '--site', site.url, '--out', first]);
  expect(suite.code, suite.stderr).toBe(0);
  const firstDir = join(first, (await readdir(first))[0]!);
  const manifest = JSON.parse(await readFile(join(firstDir, 'suite.json'), 'utf8')) as { cells: { record: string }[] };

  const folder = join(work, 'baselines');
  const file = join(folder, 'plain-keys.json');
  const saved = await node(['baseline', 'save', join(firstDir, manifest.cells[0]!.record), file]);
  expect(saved.code, saved.stderr).toBe(0);
  const baseline = JSON.parse(await readFile(file, 'utf8')) as { keys: { key: { vendor: string; event: string } }[] };
  const [removed] = baseline.keys;
  expect(removed).toBeDefined();
  const { vendor, event } = removed!.key;
  baseline.keys = baseline.keys.filter((k) => !(k.key.vendor === vendor && k.key.event === event));
  expect(baseline.keys.some((k) => k.key.vendor === vendor && k.key.event === event)).toBe(false);
  await writeFile(file, JSON.stringify(baseline));

  const second = join(work, 'second');
  const drift = await node(['suite', scenarios, '--site', site.url, '--out', second, '--baseline', folder]);
  expect(drift.code, drift.stderr).toBe(1);
  const lines = drift.stdout.split('\n');
  const heading = lines.indexOf('Baseline drift');
  expect(heading).toBeGreaterThan(-1);
  expect(lines[heading + 1]).toMatch(/1 added/);
  const keyLine = lines[heading + 2]!.trim();
  expect(keyLine.startsWith(`added ${vendor} ${event}`)).toBe(true);

  const secondDir = join(second, (await readdir(second))[0]!);
  const written = JSON.parse(await readFile(join(secondDir, 'suite.json'), 'utf8')) as { cells: { baseline: { changes: string[] } }[] };
  expect(written.cells[0]!.baseline.changes).toContain(keyLine);

  const html = join(work, 'report.html');
  const report = await node(['report', secondDir, '--html', html]);
  expect(report.code, report.stderr).toBe(0);
  expect(await readFile(html, 'utf8')).toContain(escapeHtml(keyLine));
});
