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
const warning = (s: Summary) => s.results.find((x) => x.note === 'exception');

// X150-1
test('an exception for one path leaves the other path failing and reports one warning', async () => {
  const { summary, code } = await runWith('exception-two', '/exception-paths', day(30));
  expect(real(summary).pass).toBe(false);
  expect(real(summary).message).toContain('x1');
  expect(code).toBe(1);
  const w = warning(summary)!;
  expect(w.pass).toBe(false);
  expect(w.severity).toBe('warn');
  expect(w.message).toContain(REASON);
  expect(w.message).toContain(`${new URL(site.url).hostname}/exception-paths/known`);
  expect(w.message).toContain('left 1 possibleRealData finding');
  expect(summary.exceptions).toEqual([
    { check: 'possibleRealData', host: new URL(site.url).hostname, path: '/exception-paths/known', reason: REASON, until: day(30), source: 'scenario', matches: 1, expired: false },
  ]);
}, 90_000);

// X150-2
test('with the other path gone the check passes, the warning stays and the run exits 0', async () => {
  const { summary, code } = await runWith('exception-one', '/exception-paths?only=a', day(30));
  expect(real(summary).pass).toBe(true);
  expect(warning(summary)).toBeDefined();
  expect(summary.ok).toBe(true);
  expect(code).toBe(0);
}, 90_000);

// X150-3, through the CLI
test('an expired exception is not applied and the run prints one warning', async () => {
  const { summary, stderr } = await runWith('exception-expired', '/exception-paths?only=a', day(-1));
  expect(real(summary).pass).toBe(false);
  expect(warning(summary)).toBeUndefined();
  expect(summary.exceptions![0]).toMatchObject({ matches: 0, expired: true });
  expect(stderr.match(/exception for .* expired on /g)).toHaveLength(1);
}, 90_000);
