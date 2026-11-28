import { createHash } from 'node:crypto';
import type { Hit } from '../packages/core/src/index.ts';
import { expect, test } from 'vitest';
import { run, runText } from './cli-helpers.ts';

interface Summary {
  results: { expectation: string; pass: boolean; severity?: string; message: string; evidence: string[] }[];
}

const NAME = 'builtin: clickIdHandover';
const MAIN = 'TEST-GCLID-MAIN-0001';
const FRAME = 'TEST-GCLID-FRAME-0002';

async function click(name: string) {
  const r = await run(name);
  const summary = JSON.parse(r.stdout) as Summary;
  return { code: r.code, stdout: r.stdout, stderr: r.stderr, results: summary.results.filter((x) => x.expectation === NAME), records: r.records! };
}

const pageViews = (hits: Hit[]) => hits.filter((h) => h.vendor === 'ga4' && h.event === 'page_view');

function expectPlanted(records: Awaited<ReturnType<typeof click>>['records'], values: string[]) {
  const hits = pageViews(records.hits);
  expect(hits).toHaveLength(2);
  const requests = hits.map((h) => records.requests.find((r) => r.id === h.requestId)!);
  expect(requests.map((r) => r.frame!.main).sort()).toEqual([false, true]);
  for (const v of values) expect(requests.some((r) => r.url.includes(`gclid=${v}`))).toBe(true);
}

test('different gclid values in the top frame and an embedded frame warn with clickIdHandover and exit 0', async () => {
  const { code, results, records } = await click('click-id-handover-differs');
  expectPlanted(records, [MAIN, FRAME]);
  expect(code).toBe(0);
  expect(results).toHaveLength(1);
  expect(results[0]!.pass).toBe(false);
  expect(results[0]!.severity).toBe('warn');
  expect(results[0]!.message).toContain('gclid differs between');
  const text = await runText('click-id-handover-differs');
  expect(text.stdout).toMatch(/WARN builtin: clickIdHandover/);
}, 150_000);

function expectInEachFrame(records: Awaited<ReturnType<typeof click>>['records'], value: string) {
  const requests = pageViews(records.hits).map((h) => records.requests.find((r) => r.id === h.requestId)!);
  const main = requests.find((r) => r.frame!.main)!;
  const embedded = requests.find((r) => !r.frame!.main)!;
  expect(main.url).toContain(`gclid=${value}`);
  expect(embedded.url).toContain(`gclid=${value}`);
}

test('builtins: clickIdHandover: fail exits 1 on the same page', async () => {
  const { code, results, records } = await click('click-id-handover-fail');
  expectPlanted(records, [MAIN, FRAME]);
  expect(code).toBe(1);
  expect(results).toHaveLength(1);
  expect(results[0]!.pass).toBe(false);
  expect(results[0]!.severity).toBe('fail');
}, 90_000);

test('the same gclid in both frames passes', async () => {
  const { code, results, records } = await click('click-id-handover-same');
  expectPlanted(records, [MAIN]);
  expectInEachFrame(records, MAIN);
  expect(code).toBe(0);
  expect(results).toHaveLength(1);
  expect(results[0]!.pass).toBe(true);
}, 90_000);

test('the gclid values are in the record and in no output', async () => {
  const { stdout, stderr, results, records } = await click('click-id-handover-differs');
  expectPlanted(records, [MAIN, FRAME]);
  const text = await runText('click-id-handover-differs');
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const result = results[0]!;
  for (const v of [MAIN, FRAME]) {
    for (const secret of [v, sha(v), v.slice(0, 12)]) {
      for (const out of [stdout, stderr, text.stdout, text.stderr, result.message, JSON.stringify(result.evidence)]) expect(out).not.toContain(secret);
    }
    expect((result.message.match(/\d+/g) ?? []).map(Number)).not.toContain(v.length);
  }
}, 150_000);
