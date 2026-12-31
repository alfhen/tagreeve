import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@tagreeve/core';
import { expect, test } from 'vitest';
import { main } from '../main.ts';
import { useTempDirs } from '../temp-dir.test-helper.ts';

const tempDir = useTempDirs();

async function reportOf(name: string) {
  const dir = await tempDir('pw-report-region-name-');
  const record = join(dir, 'run.jsonl');
  const run = { type: 'run', id: newId('run'), recordSchemaVersion: 5, scenario: 's.yml', site: 'http://localhost:3000', startedAt: 0, pingwrightVersion: '0.16.0', browser: { name: 'chromium', version: '1' }, networkMode: 'stub', gtmOverride: null, containerVersions: {}, identity: null, region: { name, locale: 'de-DE', timezone: 'Europe/Berlin' } };
  await writeFile(record, `${JSON.stringify(run)}\n`);
  const html = join(dir, 'out.html');
  const err: string[] = [];
  const code = await main(['report', record, '--html', html], { stdout: () => {}, stderr: (t) => err.push(t) });
  return { code, err: err.join(''), html: await readFile(html, 'utf8').catch(() => undefined) };
}

// G160-2: the report refuses what `baseline save` refuses.
test('a report of a record whose region name is not a region name exits 2 and writes nothing', async () => {
  const r = await reportOf('EU');
  expect(r.code).toBe(2);
  expect(r.err).toContain('is from a region whose name is not a region name');
  expect(r.html).toBeUndefined();
});

test('a report of a record with a valid region name shows the region', async () => {
  const r = await reportOf('eu');
  expect(r.code, r.err).toBe(0);
  expect(r.html).toContain('eu (de-DE, Europe/Berlin)');
});
