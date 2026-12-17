import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, runCli, scenario, site } from './cli-helpers.ts';

const EMAIL = 'pw-meta@example.com';
const PHONE = '+46701740620';
const FIRSTNAME = 'quokkaname';
const HASH = createHash('sha256').update(EMAIL).digest('hex');
const SIX = ['email', 'phone', 'firstname', 'lastname', 'address', 'postcode'];
const base = () => ['run', scenario('meta-sgtm-identifiers'), '--site', site.url, '--out', outDir];

function payloadOf(url: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(new URL(url).searchParams.get('a')!, 'base64').toString()) as Record<string, unknown>;
}

function noValues(text: string): void {
  for (const v of [EMAIL, encodeURIComponent(EMAIL), PHONE, FIRSTNAME, HASH]) expect(text).not.toContain(v);
}

test('the page sends personal fields before an answer, and the run warns by name only', async () => {
  const json = await runCli([...base(), '--json']);
  const records = json.records!;
  const hits = records.hits.filter((h) => h.vendor === 'meta-sgtm');
  expect(hits).toHaveLength(3);
  expect(records.consentEpochs.every((e) => e.label === 'undecided')).toBe(true);
  const payloads = hits.map((h) => payloadOf(records.requests.find((r) => r.id === h.requestId)!.url));
  expect(payloads[0]).toMatchObject({ email: EMAIL, phone: PHONE, firstname: FIRSTNAME });
  expect(payloads[1]!.email).toBe(HASH);
  for (const n of SIX) expect(payloads[2]![n]).toBe(false);

  expect(json.code).toBe(0);
  const summary = JSON.parse(json.stdout) as { results: { expectation: string; pass: boolean; severity?: string; message: string; evidence: string[] }[] };
  const early = summary.results.find((r) => r.expectation === 'builtin: earlyIdentifiers')!;
  expect(early.pass).toBe(false);
  expect(early.severity).toBe('warn');
  expect(early.message).toContain('meta-sgtm email, firstname, phone (ads unknown)');
  expect(early.message).not.toContain('(analytics unknown)');
  expect(early.evidence).toEqual(hits.slice(0, 2).map((h) => h.id));
  expect(summary.results.find((r) => r.expectation === 'builtin: possibleRealData')!.pass).toBe(true);

  const text = await runCli(base());
  expect(text.code).toBe(0);
  expect(text.stdout).toContain('WARN builtin: earlyIdentifiers');
  expect(text.stdout).toContain('meta-sgtm email, firstname, phone (ads unknown)');
  noValues(text.stdout + text.stderr);
  noValues(json.stdout + json.stderr);
  noValues(JSON.stringify(hits));
}, 240_000);

test('the HTML report marks meta-sgtm as identifiers sent before an answer and holds no value', async () => {
  const json = await runCli([...base(), '--json']);
  const records = json.records!;
  const decoded = records.requests.map((r) => (new URL(r.url).searchParams.get('a') ? Buffer.from(new URL(r.url).searchParams.get('a')!, 'base64').toString() : '')).join('\n');
  for (const v of [EMAIL, PHONE, FIRSTNAME, HASH]) expect(decoded).toContain(v);
  const file = join(outDir, 'meta-sgtm-identifiers.html');
  const path = (JSON.parse(json.stdout) as { path: string }).path;
  expect((await runCli(['report', path, '--html', file])).code).toBe(0);
  const html = await readFile(file, 'utf8');
  const row = html.split('<tr').find((r) => /\(meta-sgtm\)<\/th>/.test(r))!;
  expect(row).toContain('class="m-leak"');
  expect(row).toContain('identifiers sent before an answer');
  const early = html.split('<li').find((l) => l.includes('builtin: earlyIdentifiers'))!;
  for (const h of records.hits.filter((x) => x.vendor === 'meta-sgtm').slice(0, 2)) expect(early).toContain(h.id);
  expect(early).toContain('(2)');
  noValues(html);
}, 240_000);
