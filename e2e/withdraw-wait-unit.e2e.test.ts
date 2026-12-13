import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { runCli, scenario, site } from './cli-helpers.ts';

test('a withdrawWait with no unit exits 2 before a browser starts and writes no record', async () => {
  const file = scenario('withdraw-wait-no-unit');
  expect(readFileSync(file, 'utf8')).toMatch(/withdrawWait: 3 \}/);
  const out = mkdtempSync(join(tmpdir(), 'tagreeve-wwu-'));
  const r = await runCli(['run', file, '--site', site.url, '--out', out, '--json']);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain('options.withdrawWait: must be <n>ms, <n>s or <n>m, from 0s to 60s');
  try {
    expect(readdirSync(out)).toEqual([]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
