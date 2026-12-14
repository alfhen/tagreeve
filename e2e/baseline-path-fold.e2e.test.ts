import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, root, run, runCli, scenario, site } from './cli-helpers.ts';

interface JsonSummary {
  path: string;
  baseline?: { drift: boolean; warnings: string[] };
}

function save(runPath: string, out: string): Promise<number> {
  return new Promise((resolve) => {
    execFile(process.execPath, [join(root, 'dist/cli.js'), 'baseline', 'save', runPath, out], { cwd: root }, (error) => {
      resolve(error ? ((error as { code?: number }).code ?? 1) : 0);
    });
  });
}

test('run text prints the missing path by name and folds the new paths, and --json keeps each line', async () => {
  const a = await run('baseline-path-fold-a');
  expect(a.code).toBe(0);
  const baselinePath = join(outDir, 'path-fold-baseline.json');
  expect(await save((JSON.parse(a.stdout) as JsonSummary).path, baselinePath)).toBe(0);

  const json = await run('baseline-path-fold-b', ['--baseline', baselinePath]);
  expect(json.code).toBe(0);
  const warnings = (JSON.parse(json.stdout) as JsonSummary).baseline!.warnings;
  const newPaths = warnings.filter((w) => w.startsWith('dataLayer new path '));
  expect(newPaths.length).toBeGreaterThanOrEqual(2);
  expect(newPaths.every((w) => w.includes('in view_item') && w.includes('frame main'))).toBe(true);
  expect(warnings.filter((w) => w.startsWith('dataLayer missing path ') && w.includes('frame main')).length).toBeGreaterThanOrEqual(1);
  expect(warnings.filter((w) => w.startsWith('dataLayer removed event view_item [') && w.includes('frame embedded'))).toHaveLength(1);
  expect(warnings.some((w) => w.startsWith('dataLayer new event view_item ['))).toBe(false);

  const text = await runCli(['run', scenario('baseline-path-fold-b'), '--site', site.url, '--out', outDir, '--baseline', baselinePath]);
  expect(text.code).toBe(0);
  const lines = text.stdout.split('\n');
  const missing = lines.findIndex((l) => l.includes('dataLayer missing path '));
  const fold = lines.findIndex((l) => l.includes(`dataLayer new or moved paths: ${newPaths.length} new`));
  expect(missing).toBeGreaterThan(-1);
  expect(fold).toBeGreaterThan(missing);
  expect(lines.some((l) => l.includes('dataLayer new path '))).toBe(false);
  expect(lines[fold]).not.toMatch(/ecommerce|item_|view_item/);
}, 240_000);
