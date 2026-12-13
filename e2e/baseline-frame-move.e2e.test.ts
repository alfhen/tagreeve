import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, root, run, runCli, scenario, site } from './cli-helpers.ts';

interface JsonSummary {
  ok: boolean;
  path: string;
  results: { pass: boolean; severity: string }[];
  baseline?: { drift: boolean; warnings: string[] };
}

function save(runPath: string, out: string): Promise<number> {
  return new Promise((resolve) => {
    execFile(process.execPath, [join(root, 'dist/cli.js'), 'baseline', 'save', runPath, out], { cwd: root }, (error) => {
      resolve(error ? ((error as { code?: number }).code ?? 1) : 0);
    });
  });
}

test('a frame move is one line in the text summary and two lines in --json', async () => {
  const a = await run('datalayer-build-a');
  expect(a.code).toBe(0);
  const baselinePath = join(outDir, 'frame-move-baseline.json');
  expect(await save((JSON.parse(a.stdout) as JsonSummary).path, baselinePath)).toBe(0);

  const json = await run('datalayer-build-b', ['--baseline', baselinePath]);
  expect(json.code).toBe(0);
  const summary = JSON.parse(json.stdout) as JsonSummary;
  expect(summary.baseline!.drift).toBe(false);
  const warnings = summary.baseline!.warnings;
  expect(warnings.filter((w) => w.startsWith('dataLayer removed event add_to_cart ['))).toHaveLength(1);
  expect(warnings.filter((w) => w.startsWith('dataLayer new event add_to_cart ['))).toHaveLength(1);

  const text = await runCli(['run', scenario('datalayer-build-b'), '--site', site.url, '--out', outDir, '--baseline', baselinePath]);
  expect(text.code).toBe(0);
  expect(text.stdout).toContain('dataLayer moved event add_to_cart from frame embedded to main');
  expect(text.stdout).not.toMatch(/removed event add_to_cart|new event add_to_cart/);
  const resultWarnings = summary.results.filter((r) => !r.pass && r.severity === 'warn').length;
  const count = resultWarnings + warnings.length - 1;
  expect(text.stdout).toContain(`Result: pass with ${count} warning${count === 1 ? '' : 's'}\n`);
}, 240_000);
