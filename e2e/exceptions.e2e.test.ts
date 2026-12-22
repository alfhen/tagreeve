import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, runCli, site } from './cli-helpers.ts';

interface Summary {
  ok: boolean;
  results: { expectation: string; pass: boolean; severity: string; note?: string; message: string }[];
  exceptions?: { host: string; path?: string; reason: string; until: string; source: string; matches: number; expired: boolean }[];
}

const REASON = 'the shop endpoint echoes the landing URL';
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function runWith(name: string, start: string, until: string) {
  const file = join(outDir, `${name}.yml`);
  const host = new URL(site.url).hostname;
  await writeFile(
    file,
    `start: ${start}\nsteps:\n  - wait: 3s\noptions:\n  seed: 1\n  allowUnknownDestination: true\n  exceptions:\n    - { check: possibleRealData, host: ${host}, path: /exception-paths/known, reason: ${REASON}, until: "${until}" }\n`,
  );
  const r = await runCli(['run', file, '--site', site.url, '--out', outDir, '--json']);
  return { ...r, summary: JSON.parse(r.stdout) as Summary };
}

const real = (s: Summary) => s.results.find((x) => x.expectation === 'builtin: possibleRealData')!;
const warnings = (s: Summary) => s.results.filter((x) => x.note === 'exception');

// X150-1
test('an exception for one path leaves the other path failing and reports one warning', async () => {
  const until = day(30);
  const { summary, code } = await runWith('exception-two', '/exception-paths', until);
  expect(real(summary).pass).toBe(false);
  expect(real(summary).message).toContain('x1');
  expect(code).toBe(1);
  expect(warnings(summary)).toHaveLength(1);
  const w = warnings(summary)[0]!;
  expect(w.expectation).toBe('builtin: possibleRealData');
  expect(w.pass).toBe(false);
  expect(w.severity).toBe('warn');
  expect(w.message).toContain(REASON);
  expect(w.message).toContain(`${new URL(site.url).hostname}/exception-paths/known`);
  expect(w.message).toContain('left 1 possibleRealData finding');
  expect(w.message).toContain(`in force until ${until}`);
  expect(summary.exceptions).toEqual([
    { check: 'possibleRealData', host: new URL(site.url).hostname, path: '/exception-paths/known', reason: REASON, until, source: 'scenario', matches: 1, expired: false },
  ]);
}, 90_000);

// X150-2
test('with the other path gone the check passes, the warning stays and the run exits 0', async () => {
  const { summary, code } = await runWith('exception-one', '/exception-paths?only=a', day(30));
  expect(real(summary).pass).toBe(true);
  expect(warnings(summary)).toHaveLength(1);
  expect(summary.ok).toBe(true);
  expect(code).toBe(0);
}, 90_000);

// X150-3, through the CLI
test('an expired exception is not applied and the run prints one warning', async () => {
  const until = day(-1);
  const { summary, stderr, code } = await runWith('exception-expired', '/exception-paths?only=a', until);
  expect(code).toBe(1);
  expect(real(summary).pass).toBe(false);
  expect(warnings(summary)).toHaveLength(0);
  expect(summary.exceptions).toEqual([
    { check: 'possibleRealData', host: new URL(site.url).hostname, path: '/exception-paths/known', reason: REASON, until, source: 'scenario', matches: 0, expired: true },
  ]);
  const expected = `Warning: the possibleRealData exception for ${new URL(site.url).hostname}/exception-paths/known (scenario) expired on ${until} and is not applied.`;
  expect(stderr.split('\n').filter((line) => line.startsWith('Warning: the possibleRealData exception'))).toEqual([expected]);
}, 90_000);
