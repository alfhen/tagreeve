import { expect, test } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { outDir, run, runCli, scenario, site } from './cli-helpers.ts';

async function realDataResult(name: string) {
  const r = await run(name);
  const summary = JSON.parse(r.stdout) as { results: { expectation: string; pass: boolean; message: string }[] };
  const check = summary.results.find((x) => x.expectation === 'builtin: possibleRealData') as { pass: boolean; message: string; evidence: string[] } | undefined;
  return check && { ...check, requests: r.records!.requests.filter((q) => check.evidence.includes(q.id)) };
}

test('a stable hashed client ID under many keys and an hmac parameter pass possibleRealData', async () => {
  const real = await realDataResult('stable-ids');
  expect(real?.message).toContain('found none');
  expect(real?.pass).toBe(true);
}, 90_000);

test('persisted-query IDs and a hashed asset name pass possibleRealData', async () => {
  const real = await realDataResult('shared-hashes');
  expect(real?.message).toContain('found none');
  expect(real?.pass).toBe(true);
}, 90_000);

test('a hashed non-identity email on a tracking request still fails possibleRealData next to persisted-query IDs', async () => {
  const real = await realDataResult('shared-hashes-leak');
  expect(real?.pass).toBe(false);
  expect(real?.message).toContain('not from the run identity');
}, 90_000);

test.each([
  ['shared-hashes-leak-nested', (q: { postData: string | null }) => q.postData?.includes('"customer"')],
  ['shared-hashes-leak-pixel', (q: { url: string }) => /\/shared-hashes\/u-[0-9a-f]{64}\.gif$/.test(q.url)],
])('%s: a hashed non-identity email where a skip rule could hide it still fails possibleRealData', async (name, isLeak) => {
  const real = await realDataResult(name);
  expect(real?.pass).toBe(false);
  expect(real?.requests.some((q) => isLeak(q))).toBe(true);
}, 90_000);

const FOLDER_LOADER = /^http:\/\/127\.0\.0\.1:\d+\/extensions\/01a29720-a400-75e9-a032-476b8dacbf5c\/test-app-426-[0-9a-f]{64}\/assets\/loader\.js/;

test('a build hash in a script folder passes possibleRealData, and the script was loaded', async () => {
  const r = await run('shared-hashes');
  const summary = JSON.parse(r.stdout) as { results: { expectation: string; pass: boolean; message: string }[] };
  const check = summary.results.find((x) => x.expectation === 'builtin: possibleRealData')!;
  expect(check.pass).toBe(true);
  expect(check.message).toContain('found none');
  const loads = r.records!.requests.filter((q) => q.resourceType === 'script' && FOLDER_LOADER.test(q.url));
  expect(loads.length).toBeGreaterThan(0);
  expect(loads.every((q) => !q.url.includes('?'))).toBe(true);
}, 90_000);

test('with ?leak=folder the only finding is the uid in that script\'s query', async () => {
  const real = await realDataResult('shared-hashes-leak-folder');
  expect(real?.requests.some((q) => q.resourceType === 'script' && FOLDER_LOADER.test(q.url) && /\?uid=[0-9a-f]{64}$/.test(q.url))).toBe(true);
  expect(real?.pass).toBe(false);
  expect(real?.message).toBe('Expected no data that is not from the run identity, found 1: uid at 127.0.0.1 x1.');
}, 90_000);

test('a hashed non-identity email under external_id still fails possibleRealData', async () => {
  const real = await realDataResult('stable-ids-leak');
  expect(real?.pass).toBe(false);
  expect(real?.message).toContain('not from the run identity');
}, 90_000);

const PREFETCH_LOADER = /^http:\/\/127\.0\.0\.1:\d+\/extensions\/01a29720-a400-75e9-a032-476b8dacbf5c\/test-app-426-9b2d4f6a8c0e1a3c5e7b9d1f3a5c7e9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c\/assets\/loader\.js$/;

test('?prefetch=folder records one other request with sec-purpose prefetch, and possibleRealData finds none', async () => {
  const file = join(outDir, 'shared-hashes-prefetch.yml');
  await writeFile(file, (await readFile(scenario('shared-hashes'), 'utf8')).replace('start: /shared-hashes', 'start: /shared-hashes?prefetch=folder'));
  const r = await runCli(['run', file, '--site', site.url, '--out', outDir, '--json']);
  const summary = JSON.parse(r.stdout) as { results: { expectation: string; pass: boolean; message: string }[] };
  const check = summary.results.find((x) => x.expectation === 'builtin: possibleRealData')!;
  const loads = r.records!.requests.filter((q) => PREFETCH_LOADER.test(q.url));
  expect(loads).toHaveLength(1);
  expect(loads[0]!.resourceType).toBe('other');
  expect(Object.entries(loads[0]!.headers).find(([k]) => k.toLowerCase() === 'sec-purpose')?.[1]).toMatch(/^prefetch/);
  expect(check.pass).toBe(true);
  expect(check.message).toContain('found none');
}, 90_000);
