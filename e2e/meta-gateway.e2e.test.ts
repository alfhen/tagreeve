import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { outDir, runCli, site } from './cli-helpers.ts';

test('the gateway POST to the fixture origin is one meta-gateway hit and is answered locally', async () => {
  const file = join(outDir, 'meta-gateway.yml');
  await writeFile(file, 'start: /meta-gateway\nsteps:\n  - wait: 3s\noptions: { seed: 1, allowUnknownDestination: true }\n');
  const r = await runCli(['run', file, '--site', site.url, '--out', outDir, '--json']);
  expect(r.code).not.toBe(2);
  const { hits, requests } = r.records!;
  const gateway = hits.filter((h) => h.vendor === 'meta-gateway');
  expect(gateway).toHaveLength(1);
  expect(gateway[0]!.params['fb.pixel_id']).toBe('100000000000001');
  const req = requests.find((q) => q.id === gateway[0]!.requestId)!;
  const url = new URL(req.url);
  expect(req.method).toBe('POST');
  expect(url.host).toBe(new URL(site.url).host);
  expect(url.pathname).toBe('/events');
  expect(req.outcome).toBe('stubbed');
}, 90_000);
