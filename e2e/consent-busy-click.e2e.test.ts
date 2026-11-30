import { join } from 'node:path';
import { readRun } from '../packages/core/src/index.ts';
import { expect, test } from 'vitest';
import { root, runCli, scenario, site, outDir } from './cli-helpers.ts';

const REASON = 'the page stayed busy for the consent timeout (2s) after the banner action started';

test('an accept that times out on a busy banner handler says why in the failure and the record', async () => {
  const r = await runCli(['run', scenario('consent-busy-click'), '--site', site.url, '--out', outDir, '--autoconsent-rules', join(root, 'fixtures/site/rules/first-click.json')]);
  expect(r.code).toBe(2);
  const line = r.stderr.split('\n').find((l) => l.startsWith('Run failed: step'));
  expect(line).toContain(`Run failed: step "consent-1": consent accept failed: ${REASON}`);
  expect(line).toContain('Raise options.consentTimeout');
  const path = /Record: (.+)/.exec(r.stderr)?.[1];
  expect(path, 'a Record line').toBeDefined();
  const records = await readRun(path!.trim());
  expect(records.run.recordSchemaVersion).toBe(5);
  const errors = records.steps.filter((s) => s.error);
  expect(errors.map((s) => s.label)).toEqual(['consent-1']);
  expect(errors[0]!.error).toContain(`consent accept failed: ${REASON}`);
}, 150_000);
