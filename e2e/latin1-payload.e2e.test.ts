import { expect, test } from 'vitest';
import type { Request } from '../packages/core/src/index.ts';
import { outDir, runCli, scenario, site } from './cli-helpers.ts';

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
const EVENT_ID = 'pw-latin-event-87654321';
const KEY = 'pw_latin_key';
const VALUE = 'pw-latin-value-caf';

const pathOf = (r: Request) => new URL(r.url).pathname;
const base = () => ['run', scenario('latin1-payload'), '--site', site.url, '--out', outDir];

function payloadOf(r: Request, param: string): { raw: string; bytes: Buffer } {
  const raw = new URL(r.url).searchParams.get(param)!;
  return { raw, bytes: Buffer.from(raw, 'base64') };
}

test('the Latin-1 meta-sgtm request is stubbed as a hit and the other one is flagged, with no payload in any output', async () => {
  const text = await runCli(base());
  const json = await runCli([...base(), '--json']);
  expect(text.code).toBe(0);
  expect(json.code).toBe(0);

  const requests = json.records!.requests;
  const meta = requests.filter((r) => pathOf(r) === '/s' && new URL(r.url).searchParams.has('a'));
  const other = requests.filter((r) => pathOf(r) === '/pwlatin' && new URL(r.url).searchParams.has('d'));
  expect(meta).toHaveLength(1);
  expect(other).toHaveLength(1);
  const metaPayload = payloadOf(meta[0]!, 'a');
  const otherPayload = payloadOf(other[0]!, 'd');
  for (const p of [metaPayload, otherPayload]) {
    expect(p.bytes.includes(0xe9)).toBe(true);
    expect(() => strictUtf8.decode(p.bytes)).toThrow();
  }
  expect(metaPayload.bytes.toString('latin1')).toContain(EVENT_ID);
  expect(otherPayload.bytes.toString('latin1')).toContain(KEY);
  expect(otherPayload.bytes.toString('latin1')).toContain(VALUE);
  expect(meta[0]!.url).toContain(encodeURIComponent(metaPayload.raw));
  expect(other[0]!.url).toContain(encodeURIComponent(otherPayload.raw));

  expect(meta[0]!.outcome).toBe('stubbed');
  expect(other[0]!.outcome).toBe('passed');
  const hits = json.records!.hits.filter((h) => h.requestId === meta[0]!.id);
  expect(hits).toHaveLength(1);
  expect(hits[0]!.vendor).toBe('meta-sgtm');
  expect(json.records!.hits.filter((h) => h.requestId === other[0]!.id)).toHaveLength(0);

  const recorded = json.records!.flags.filter((f) => f.kind === 'undecodedPayload');
  expect(recorded).toHaveLength(1);
  expect(recorded[0]!.recordIds).toEqual([other[0]!.id]);
  for (const part of ['/pwlatin', '1 request(s)', '"d"']) expect(recorded[0]!.detail).toContain(part);

  const summary = JSON.parse(json.stdout) as { flags: { kind: string; detail: string }[]; hits: Record<string, Record<string, number>> };
  const flags = summary.flags.filter((f) => f.kind === 'undecodedPayload');
  expect(flags).toHaveLength(1);
  expect(summary.hits['meta-sgtm']).toEqual({ ViewContent: 1 });

  const lines = text.stdout.split('\n');
  expect(lines.some((l) => l.trimStart().startsWith('meta-sgtm:'))).toBe(true);
  const flagLines = lines.filter((l) => l.includes('undecodedPayload'));
  expect(flagLines).toHaveLength(1);
  expect(flagLines[0]).toContain(flags[0]!.detail);
  expect(lines.findIndex((l) => l.includes('undecodedPayload'))).toBeGreaterThan(lines.findIndex((l) => l.trim() === 'Flags'));

  for (const leak of [metaPayload.raw, encodeURIComponent(metaPayload.raw), otherPayload.raw, encodeURIComponent(otherPayload.raw), KEY, VALUE, EVENT_ID]) {
    for (const out of [recorded[0]!.detail, flags[0]!.detail, text.stdout, text.stderr, json.stdout, json.stderr]) expect(out).not.toContain(leak);
  }
}, 240_000);
