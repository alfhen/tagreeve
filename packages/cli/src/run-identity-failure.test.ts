import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import type { RunArgs } from './args.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();

// The record file is empty, so reading it back for the identity export fails after a run that finished.
vi.mock('@tagreeve/recorder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tagreeve/recorder')>();
  return {
    ...actual,
    recordScenario: async (options: { outDir: string }) => {
      const { writeFile: write } = await import('node:fs/promises');
      const path = `${options.outDir}/run.jsonl`;
      await write(path, '');
      const records = {
        run: { type: 'run', id: 'run_1', scenario: 's.yml', gtmOverride: null },
        requests: [], steps: [], checkpoints: [], responses: [], hits: [], dataLayerEvents: [], consentEpochs: [],
        collectorReports: [], invalidReports: [], flags: [], results: [],
      };
      return { path, records };
    },
  };
});

const { runCommand } = await import('./run.ts');

test('J160: an identity file that cannot be written after a finished run exits 2 and prints the runFailed error with the record', async () => {
  const dir = await tempDir('pw-identity-fail-');
  const scenario = join(dir, 's.yml');
  await writeFile(scenario, 'start: /\nexpect:\n  must: []\n  mustNot: []\n');
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCommand(
    { scenario, site: 'http://127.0.0.1:9', out: dir, vars: {}, autoconsentRules: [], json: true, identityOut: join(dir, 'id.json') } as unknown as RunArgs,
    { stdout: (t) => out.push(t), stderr: (t) => err.push(t) },
  );
  expect(code).toBe(2);
  expect(err.join('')).toMatch(/Cannot write the identity file .*id\.json: .+\.\n/);
  expect(JSON.parse(out.join(''))).toEqual({ error: { reason: 'runFailed' }, record: join(dir, 'run.jsonl') });
});
