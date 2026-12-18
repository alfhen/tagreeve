import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, run, runCli } from './cli-helpers.ts';

test('C140 compares value classes without disclosing pushed values', async () => {
  const a = await run('datalayer-classes-a');
  const b = await run('datalayer-classes-b');
  expect(a.code).toBe(0);
  expect(b.code).toBe(0);
  const pathA = (JSON.parse(a.stdout) as { path: string }).path;
  const pathB = (JSON.parse(b.stdout) as { path: string }).path;
  const args = JSON.stringify(a.records!.dataLayerEvents.map((e) => e.args));
  expect(args).toContain('gid://shopify/ProductVariant/40000000001');
  expect(args).toContain('USD');
  const diff = await runCli(['diff', pathA, pathB]);
  expect(diff.code).toBe(0);
  expect(diff.stdout).toContain('class change ecommerce.items[*].item_id: gid variant -> numeric in purchase');
  expect(diff.stdout).toContain('class change ecommerce.currency: currency code -> empty in purchase');
  const baseline = join(outDir, 'classes-baseline.json');
  const save = await runCli(['baseline', 'save', pathA, baseline]);
  expect(save.code).toBe(0);
  const check = await run('datalayer-classes-b', ['--baseline', baseline]);
  expect(check.code).toBe(0);
  const json = JSON.parse(check.stdout) as { baseline: { drift: boolean; warnings: string[] } };
  expect(json.baseline.drift).toBe(false);
  expect(json.baseline.warnings.filter((w) => w.startsWith('dataLayer class change '))).toHaveLength(2);
  const invalidPath = join(outDir, 'invalid-classes.json');
  const invalid = JSON.parse(await readFile(baseline, 'utf8')) as { dataLayer: { paths: { classes?: string[] }[] }[] };
  invalid.dataLayer[0]!.paths[0]!.classes = ['secret'];
  await writeFile(invalidPath, JSON.stringify(invalid));
  const rejected = await run('datalayer-classes-b', ['--baseline', invalidPath]);
  expect(rejected.code).toBe(2);
  expect(rejected.stderr).toContain('invalid dataLayer section');
  for (const text of [a.stdout, a.stderr, b.stdout, b.stderr, diff.stdout, diff.stderr, save.stdout, save.stderr, check.stdout, check.stderr, await readFile(baseline, 'utf8')]) {
    expect(text).not.toContain('40000000001');
    expect(text).not.toContain('USD');
    expect(text).not.toContain('gid://');
  }
}, 240_000);
