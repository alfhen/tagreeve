import { createServer } from 'node:net';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, runCli, scenario, site } from './cli-helpers.ts';

const VENDOR = 'fixture-vendor';

async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

test('a script from a closed port on a listed host gives a vendorHostBlocked flag', async () => {
  const port = await closedPort();
  const listFile = join(outDir, 'blocked-trackers.json');
  await writeFile(listFile, JSON.stringify([{ vendor: VENDOR, host: 'blocked.localhost', source: 'https://example.com/fixture-vendor-docs' }]));
  const base = ['run', scenario('vendor-host-blocked'), '--site', site.url, '--out', outDir, '--var', `port=${port}`];

  const json = await runCli([...base, '--json', '--tracker-list', listFile]);
  const records = json.records!;
  const failed = records.requests.filter((r) => new URL(r.url).hostname === 'blocked.localhost');
  expect(failed).toHaveLength(1);
  expect(failed[0]).toMatchObject({ outcome: 'failed', failure: 'net::ERR_CONNECTION_REFUSED' });
  const blocked = records.flags.filter((f) => f.kind === 'vendorHostBlocked');
  expect(blocked).toHaveLength(1);
  const detail = blocked[0]!.detail;
  expect(blocked[0]!.recordIds).toEqual([failed[0]!.id]);
  expect(detail.startsWith(`blocked.localhost (${VENDOR})`)).toBe(true);
  expect(detail).toContain('net::ERR_CONNECTION_REFUSED');
  expect(detail.endsWith('may block it.')).toBe(true);
  for (const leak of ['lib.js', '?', 'http://']) expect(detail).not.toContain(leak);
  const summary = JSON.parse(json.stdout) as { path: string; flags: { kind: string; detail: string }[] };
  expect(summary.flags).toContainEqual({ kind: 'vendorHostBlocked', detail });

  const text = await runCli([...base, '--tracker-list', listFile]);
  expect(text.stdout).toMatch(/Flags[\s\S]*vendorHostBlocked: blocked\.localhost/);
  expect(text.stdout).toContain(detail);

  const baseline = join(outDir, 'vendor-blocked-baseline.json');
  const saved = await runCli(['baseline', 'save', summary.path, baseline]);
  expect(saved.code).toBe(0);
  expect(saved.stderr).toContain(`Warning: ${detail}`);
  expect(saved.stderr).toContain('saves those hits as missing');

  const plain = await runCli([...base, '--json']);
  const plainFailed = plain.records!.requests.filter((r) => new URL(r.url).hostname === 'blocked.localhost');
  expect(plainFailed).toHaveLength(1);
  expect(plainFailed[0]).toMatchObject({ outcome: 'failed', failure: 'net::ERR_CONNECTION_REFUSED' });
  expect(plain.records!.flags.some((f) => f.kind === 'vendorHostBlocked')).toBe(false);
}, 240_000);
