import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { readRun, type Request } from '../packages/core/src/index.ts';
import { outDir, runCli, scenario, site } from './cli-helpers.ts';

const PAYLOAD = Buffer.from(JSON.stringify({ pw_fake_key: 'pw-fake-value-0001' })).toString('base64');
const FAKE_VALUE = 'pw-fake-value-0001';
const PATH = '/pwpath/t';

const undecodedOf = (requests: Request[]) => requests.filter((r) => new URL(r.url).pathname === PATH);
// The tracker list does not accept `localhost`, so the site is the loopback address.
const siteUrl = () => `http://127.0.0.1:${new URL(site.url).port}`;
const base = () => ['run', scenario('undecoded-payload'), '--site', siteUrl(), '--out', outDir];

function noPayload(text: string): void {
  for (const leak of [PAYLOAD, encodeURIComponent(PAYLOAD), FAKE_VALUE, 'pw_fake_key']) expect(text).not.toContain(leak);
}

test('a stub run prints the flag once under Flags, exits 0 and holds no payload', async () => {
  const text = await runCli(base());
  expect(text.code).toBe(0);
  const lines = text.stdout.split('\n');
  const flagLines = lines.filter((l) => l.includes('undecodedPayload'));
  expect(flagLines).toHaveLength(1);
  expect(lines.findIndex((l) => l.includes('undecodedPayload'))).toBeGreaterThan(lines.findIndex((l) => l.trim() === 'Flags'));
  expect(lines.some((l) => l.trim() === 'Flags')).toBe(true);

  const json = await runCli([...base(), '--json']);
  expect(json.code).toBe(0);
  const summary = JSON.parse(json.stdout) as { pass: boolean; flags: { kind: string; detail: string }[] };
  expect(summary.pass).toBe(true);
  const flags = summary.flags.filter((f) => f.kind === 'undecodedPayload');
  expect(flags).toHaveLength(1);
  expect(flagLines[0]).toContain(flags[0]!.detail);
  expect(flags[0]!.detail.startsWith(`127.0.0.1${PATH}: 1 request(s) with an encoded payload in "d"`)).toBe(true);

  const records = json.records!;
  expect(records.run.recordSchemaVersion).toBe(5);
  const requests = undecodedOf(records.requests);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.outcome).toBe('passed');
  expect(requests[0]!.url).toContain(encodeURIComponent(PAYLOAD));
  expect(Buffer.from(new URL(requests[0]!.url).searchParams.get('d')!, 'base64').toString()).toContain(FAKE_VALUE);
  const recorded = records.flags.filter((f) => f.kind === 'undecodedPayload');
  expect(recorded).toHaveLength(1);
  expect(recorded[0]!.recordIds).toEqual(requests.map((r) => r.id));
  noPayload(recorded[0]!.detail);
  noPayload(text.stdout + text.stderr);
  noPayload(json.stdout + json.stderr);
}, 240_000);

test('a tracker list entry for the path stubs the request and removes the flag', async () => {
  const listFile = join(outDir, 'undecoded-trackers.json');
  await writeFile(listFile, JSON.stringify([{ vendor: 'fixture-vendor', host: '127.0.0.1', paths: [PATH], source: 'https://example.com/fixture-vendor-docs' }]));
  const json = await runCli([...base(), '--json', '--tracker-list', listFile]);
  expect(json.code).toBe(0);
  const requests = undecodedOf(json.records!.requests);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.outcome).toBe('stubbed');
  expect(json.records!.flags.some((f) => f.kind === 'undecodedPayload')).toBe(false);
}, 240_000);

test('a one-cell suite prints the flag on stderr and keeps exit 0', async () => {
  const dir = join(outDir, 'undecoded-suite');
  const out = join(outDir, 'undecoded-suite-out');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'undecoded-payload.yml'), await readFile(scenario('undecoded-payload'), 'utf8'));
  const r = await runCli(['suite', dir, '--site', siteUrl(), '--out', out]);
  expect(r.code).toBe(0);
  const warnings = r.stderr.split('\n').filter((l) => l.startsWith('Warning: ') && l.includes('127.0.0.1'));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(/^Warning: .*: 127\.0\.0\.1\/pwpath\/t: 1 request\(s\) with an encoded payload in "d" matched no decoder/);
  noPayload(r.stderr);
  const [id] = await readdir(out);
  const manifest = JSON.parse(await readFile(join(out, id!, 'suite.json'), 'utf8')) as { suiteSchemaVersion: number };
  expect(manifest.suiteSchemaVersion).toBe(3);
  const files = (await readdir(join(out, id!))).filter((f) => f.endsWith('.jsonl'));
  expect((await readRun(join(out, id!, files[0]!))).flags.filter((f) => f.kind === 'undecodedPayload')).toHaveLength(1);
}, 240_000);
