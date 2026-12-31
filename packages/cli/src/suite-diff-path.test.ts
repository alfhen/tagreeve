import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { useTempDirs } from './temp-dir.test-helper.ts';

const opened: string[] = [];

vi.mock('@tagreeve/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tagreeve/core')>();
  return {
    ...real,
    readRun: async (path: string) => {
      opened.push(path);
      return real.readRun(path);
    },
  };
});

const { loadSuiteForDiff } = await import('./suite-diff.ts');
const tempDir = useTempDirs();

const run = {
  type: 'run',
  id: 'run_0123456789ABCDEFGHJKMNPQRS',
  scenario: 'c',
  site: 'http://localhost:1234',
  startedAt: 1_800_000_000_000,
  pingwrightVersion: '0.0.0',
  browser: { name: 'chromium', version: '156.0.0.0' },
  networkMode: 'stub',
  gtmOverride: null,
  containerVersions: {},
  identity: null,
};

test('the record is opened by the path that was checked, not by the path the manifest names', async () => {
  const dir = await tempDir('pw-suite-diff-path-');
  await mkdir(join(dir, 'suite'));
  await writeFile(join(dir, 'suite', 'real.jsonl'), `${JSON.stringify(run)}\n`);
  await symlink(join(dir, 'suite', 'real.jsonl'), join(dir, 'suite', 'c.jsonl'));
  const manifest = { suiteSchemaVersion: 3, id: 's', startedAt: 1_800_000_000_000, site: 'http://localhost:1234', stores: [], variants: ['published'], cells: [{ scenario: 'c', variant: 'published', labels: {}, status: 'pass', exitCode: 0, record: 'c.jsonl' }], diffs: [], exitCode: 0 };
  await writeFile(join(dir, 'suite', 'suite.json'), JSON.stringify(manifest));
  await loadSuiteForDiff(join(dir, 'suite'), { stdout: () => {}, stderr: () => {} });
  expect(opened).toEqual([join(await realpath(join(dir, 'suite')), 'real.jsonl')]);
});
