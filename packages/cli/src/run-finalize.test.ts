import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { parseScenario, type Scenario } from '@tagreeve/expect';
import { Scrubber } from '@tagreeve/recorder';
import type { RunSpec } from './run.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();

// A run that finished and wrote a record the CLI cannot rename, which is how a record finalization failure after a good run looks.
vi.mock('@tagreeve/recorder', async (importOriginal) => {
  const original = await importOriginal<typeof import('@tagreeve/recorder')>();
  return { ...original, recordScenario: async (opts: { outDir: string }) => ({ path: `${opts.outDir}/ghost.jsonl`, records: { run: {}, requests: [], hits: [] } }) };
});

const { executeRun, redactFailure } = await import('./run.ts');

const VALID = 'start: /\nsteps:\n  - visit: /\nexpect:\n  must: []\n  mustNot: []\n';

test('J160: a record that cannot be finalized after a finished run is a runFailed error with its path, not a crash', async () => {
  const out = await tempDir('pw-finalize-');
  const spec = { parsed: parseScenario(VALID) as Scenario, scenarioName: 's', network: 'stub', site: 'http://127.0.0.1:9', out, label: 'x', autoconsentRules: [], trackers: [] } as unknown as RunSpec;
  const err: string[] = [];
  const outcome = await executeRun(spec, { stdout: () => undefined, stderr: (t) => void err.push(t) });
  expect(outcome.code).toBe(2);
  expect(outcome.failure).toEqual({ reason: 'runFailed' });
  expect(outcome.path).toBe(join(out, 'ghost.jsonl'));
  expect(err.join('')).toBe('Run failed: the record could not be finalized.\n');
});

test('J160: redaction keeps the keys and the reason of the error, and redacts only the values that quote the auth', () => {
  // The auth is also a key name and the reason, which a text or deep scrub would rewrite.
  const failure = { reason: 'hitWaitTimeout' as const, step: 'wait-1', wait: { vendor: ['ga4'], event: ['purchase'], host: ['wait.example'], timeoutMs: 1000 } };
  expect(redactFailure(failure, new Scrubber('hitWaitTimeout'))).toEqual(failure);
  const redacted = redactFailure(failure, new Scrubber('wait'));
  expect(Object.keys(redacted)).toEqual(['reason', 'step', 'wait']);
  expect(Object.keys(redacted.wait!)).toEqual(['vendor', 'event', 'host', 'timeoutMs']);
  expect(redacted.reason).toBe('hitWaitTimeout');
  expect(redacted.step).not.toContain('wait');
  expect(redacted.wait!.host![0]).not.toContain('wait');
  expect(redacted.wait!.timeoutMs).toBe(1000);
});
