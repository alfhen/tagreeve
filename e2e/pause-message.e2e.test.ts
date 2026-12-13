import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, root, runCli, site } from './cli-helpers.ts';

test('suite --pause -1s exits 2 with the range message and starts no cell', async () => {
  const result = await runCli(['suite', join(root, 'e2e/suites/clean'), '--site', site.url, '--out', outDir, '--pause', '-1s']);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain('--pause takes <n>ms, <n>s or <n>m, from 0s to 10m, got "-1s"');
  expect(result.stdout + result.stderr).not.toContain('Running ');
}, 60_000);
