import type { DataLayerEvent, Hit } from '../packages/core/src/index.ts';
import { expect, test } from 'vitest';
import { run, runText } from './cli-helpers.ts';

interface Summary {
  results: { expectation: string; pass: boolean; severity?: string; message: string; evidence: string[] }[];
}

const NAME = 'builtin: consentModeOrder';
const CID = '7777777777.8888888888';

async function gap(name: string) {
  const r = await run(name);
  const summary = JSON.parse(r.stdout) as Summary;
  const records = r.records!;
  const hit = records.hits.find((h: Hit) => h.vendor === 'ga4' && h.event === 'page_view');
  const update = records.dataLayerEvents.find((e: DataLayerEvent) => e.frame?.main === true && e.args[0] === 'consent' && e.args[1] === 'update');
  const granted = records.consentEpochs.find((e) => e.label === 'granted');
  const sent = records.dataLayerEvents.find((e: DataLayerEvent) => e.event === 'hit_sent');
  return { code: r.code, stdout: r.stdout, result: summary.results.find((x) => x.expectation === NAME), records, hit, update, granted, sent };
}

test('a denied hit sent inside the accept handler warns for the update gap', async () => {
  const { code, result, hit, update, granted, sent } = await gap('consent-update-gap-sync');
  expect(hit, 'a GA4 page_view hit').toBeDefined();
  expect(hit!.params.tid).toBe('G-PWTEST0001');
  expect(Object.values(hit!.consent).some((v) => v === 'denied')).toBe(true);
  expect(update, 'a main frame consent update push').toBeDefined();
  expect(granted, 'a granted epoch').toBeDefined();
  expect(granted!.decisionT).toBeDefined();
  expect(granted!.decisionT!).toBeLessThanOrEqual(hit!.t);
  // The hit's time is when its request reached Tagreeve, a few ms after the send, so it can land after the action end, which is read on the page clock.
  // The push right after the send is on the page clock too.
  expect(sent, 'the hit_sent push').toBeDefined();
  expect(sent!.t).toBeLessThan(granted!.startT);
  expect(hit!.t).toBeLessThan(update!.t);
  expect(code).toBe(0);
  expect(result).toBeDefined();
  expect(result!.pass).toBe(false);
  expect(result!.severity).toBe('warn');
  expect(result!.evidence).toContain(hit!.id);
  expect(result!.message).toContain('1 Google hit was sent');
  expect(result!.message).toContain('says');
}, 150_000);

test('a hit sent 100 ms after the click still warns', async () => {
  const { code, result, hit, update } = await gap('consent-update-gap-delay');
  expect(hit, 'a GA4 page_view hit').toBeDefined();
  expect(update, 'a main frame consent update push').toBeDefined();
  expect(hit!.t).toBeLessThan(update!.t);
  expect(code).toBe(0);
  expect(result).toBeDefined();
  expect(result!.pass).toBe(false);
  expect(result!.severity).toBe('warn');
  expect(result!.evidence).toContain(hit!.id);
}, 150_000);

test('a hit sent after the update push passes', async () => {
  const { code, result, hit, update } = await gap('consent-update-gap-after');
  expect(hit, 'a GA4 page_view hit').toBeDefined();
  expect(update, 'a main frame consent update push').toBeDefined();
  expect(update!.t).toBeLessThan(hit!.t);
  expect(code).toBe(0);
  expect(result).toBeDefined();
  expect(result!.pass).toBe(true);
}, 150_000);

test('the warning prints no client ID', async () => {
  const { result, stdout, records, hit } = await gap('consent-update-gap-sync');
  expect(JSON.stringify(records.requests), 'a request that holds the client ID').toContain(CID);
  expect(hit).toBeDefined();
  expect(result).toBeDefined();
  expect(result!.pass).toBe(false);
  expect(result!.message).not.toContain(CID);
  expect(JSON.stringify(result!.evidence)).not.toContain(CID);
  expect(stdout).not.toContain(CID);
  const text = await runText('consent-update-gap-sync');
  expect(text.stdout).toMatch(/consentModeOrder/);
  expect(text.stdout).not.toContain(CID);
  expect(text.stderr).not.toContain(CID);
}, 150_000);
