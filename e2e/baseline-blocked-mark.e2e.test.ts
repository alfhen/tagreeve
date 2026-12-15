import { createServer as createHttpServer, type Server } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, runCli, scenario, site } from './cli-helpers.ts';

const MARK = ' (vendor host blocked)';

// The script sends one pixel to its own host, so the vendor has a hit only while the script loads.
const LIB = "new Image().src = new URL('/collect?en=lib_loaded', document.currentScript.src).href;\n";

function serve(): Promise<{ server: Server; port: number }> {
  const server = createHttpServer((req, res) => {
    if (req.url?.startsWith('/lib.js')) {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(LIB);
    } else {
      res.writeHead(204);
      res.end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port })));
}

const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

test('a removed key of a blocked vendor host is marked in the text and unmarked in --json', async () => {
  const listFile = join(outDir, 'blocked-mark-trackers.json');
  await writeFile(listFile, JSON.stringify([{ vendor: 'fixture-vendor', host: 'blocked.localhost', source: 'https://example.com/fixture-vendor-docs' }]));
  const { server, port } = await serve();
  const base = ['run', scenario('baseline-blocked-mark'), '--site', site.url, '--out', outDir, '--var', `port=${port}`, '--tracker-list', listFile];

  let closed = false;
  try {
    const served = await runCli([...base, '--json']);
    expect(served.records!.hits.some((h) => h.vendor === 'fixture-vendor')).toBe(true);
    const baseline = join(outDir, 'blocked-mark-baseline.json');
    const saved = await runCli(['baseline', 'save', (JSON.parse(served.stdout) as { path: string }).path, baseline]);
    expect(saved.code).toBe(0);
    const keys = (JSON.parse(await readFile(baseline, 'utf8')) as { keys: { key: { vendor: string } }[] }).keys;
    expect(keys.some((k) => k.key.vendor === 'fixture-vendor')).toBe(true);

    await close(server);
    closed = true;

    const json = await runCli([...base, '--json', '--baseline', baseline]);
    const refused = json.records!.requests.filter((r) => new URL(r.url).hostname === 'blocked.localhost');
    expect(refused.length).toBeGreaterThan(0);
    expect(refused[0]).toMatchObject({ outcome: 'failed', failure: 'net::ERR_CONNECTION_REFUSED' });
    expect(json.code).toBe(1);
    const changes = (JSON.parse(json.stdout) as { baseline: { changes: string[] } }).baseline.changes;
    const removed = changes.filter((l) => l.startsWith('removed fixture-vendor '));
    expect(removed).toHaveLength(1);
    expect(changes.some((l) => l.includes('vendor host blocked'))).toBe(false);

    const text = await runCli([...base, '--baseline', baseline]);
    expect(text.code).toBe(1);
    expect(text.stdout).toMatch(/vendorHostBlocked: blocked\.localhost/);
    const marked = text.stdout.split('\n').filter((l) => l.startsWith('  removed fixture-vendor '));
    expect(marked).toHaveLength(1);
    expect(marked[0]!.endsWith(MARK)).toBe(true);
    expect(marked[0]).not.toContain('blocked.localhost');
    expect(marked[0]).toBe(`  ${removed[0]}${MARK}`);
  } finally {
    if (!closed) await close(server);
  }
}, 240_000);
