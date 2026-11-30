import { join } from 'node:path';
import type { DataLayerEvent, Hit } from '../packages/core/src/index.ts';
import { expect, test } from 'vitest';
import { root, run, runCli, scenario, site, outDir } from './cli-helpers.ts';

interface Summary {
  results: { expectation: string; pass: boolean; severity?: string; message: string; evidence: string[] }[];
}

const NAME = 'builtin: consentModeOrder';
const CID = '7777777777.8888888888';
const rules = ['--autoconsent-rules', join(root, 'fixtures/site/rules/first-click.json')];

async function firstClick() {
  const r = await run('consent-first-click', rules);
  const summary = JSON.parse(r.stdout) as Summary;
  const records = r.records!;
  const hit = records.hits.find((h: Hit) => h.vendor === 'ga4' && h.event === 'page_view');
  const update = records.dataLayerEvents.find((e: DataLayerEvent) => e.frame?.main === true && e.args[0] === 'consent' && e.args[1] === 'update');
  const click = records.dataLayerEvents.find((e: DataLayerEvent) => (e.args[0] as { event?: string } | undefined)?.event === 'accept_click');
  const granted = records.consentEpochs.find((e) => e.label === 'granted');
  return { r, code: r.code, stdout: r.stdout, result: summary.results.find((x) => x.expectation === NAME), records, hit, update, click, granted };
}

test('a denied hit sent inside an autoconsent click warns for the update gap', async () => {
  const { code, result, records, hit, update, granted, click } = await firstClick();
  expect(hit, 'a GA4 page_view hit').toBeDefined();
  expect(hit!.params.tid).toBe('G-PWTEST0001');
  expect(Object.values(hit!.consent).some((v) => v === 'denied')).toBe(true);
  expect(update, 'a main frame consent update push').toBeDefined();
  expect(hit!.t).toBeLessThan(update!.t);
  expect(update!.t - hit!.t).toBeGreaterThanOrEqual(400);
  expect(granted, 'a granted epoch').toBeDefined();
  expect(hit!.t).toBeLessThan(granted!.startT);
  // The hit's own time lags the click by a few ms, so only the decision start against the click tells a late read apart.
  expect(click, 'the accept_click push').toBeDefined();
  expect(granted!.decisionT, 'the decision start').toBeDefined();
  expect(granted!.decisionT!).toBeLessThanOrEqual(click!.t);
  expect(code).toBe(0);
  expect(result).toBeDefined();
  expect(result!.pass).toBe(false);
  expect(result!.severity).toBe('warn');
  expect(result!.evidence).toContain(hit!.id);
  expect(result!.message).toContain('1 Google hit was sent');
  expect(result!.message).toContain('says');
  expect(records.run.recordSchemaVersion).toBe(5);
}, 150_000);

test('the decision starts before the click handler runs', async () => {
  const { click, granted } = await firstClick();
  expect(click, 'the accept_click push').toBeDefined();
  expect(granted, 'a granted epoch').toBeDefined();
  expect(granted!.decisionT).toBeDefined();
  expect(click!.t).toBeDefined();
  expect(granted!.decisionT!).toBeLessThanOrEqual(click!.t);
  expect(granted!.decisionT!).toBeLessThanOrEqual(granted!.startT);
}, 150_000);

test('the warning prints no client ID', async () => {
  const { result, stdout, records } = await firstClick();
  expect(JSON.stringify(records.requests), 'a request that holds the client ID').toContain(CID);
  expect(result).toBeDefined();
  expect(result!.pass).toBe(false);
  expect(result!.message).not.toContain(CID);
  expect(JSON.stringify(result!.evidence)).not.toContain(CID);
  expect(stdout).not.toContain(CID);
  const text = await runCli(['run', scenario('consent-first-click'), '--site', site.url, '--out', outDir, ...rules]);
  expect(text.stdout).toMatch(/consentModeOrder/);
  expect(text.stdout).not.toContain(CID);
  expect(text.stderr).not.toContain(CID);
}, 150_000);
