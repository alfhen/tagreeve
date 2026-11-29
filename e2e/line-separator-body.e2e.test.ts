import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, run, runCli } from './cli-helpers.ts';

const PS = String.fromCharCode(0x2029);

test('a body that holds U+2029 is recorded, and report reads the record', async () => {
  const r = await run('line-separator-body');
  const { path } = JSON.parse(r.stdout) as { path: string };
  const raw = await readFile(path, 'utf8');
  expect(raw.includes('before\\u2029after') || raw.includes(`before${PS}after`)).toBe(true);
  expect(r.records?.requests.some((q) => (q.postData ?? '').includes(`before${PS}after`))).toBe(true);

  const out = join(outDir, 'line-separator-body.html');
  const report = await runCli(['report', path, '--html', out]);
  expect(report.stderr).not.toContain('invalid JSON');
  expect(report.code).toBe(0);
}, 90_000);
