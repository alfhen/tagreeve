import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readRun } from '../packages/core/src/index.ts';
import { expect, test } from 'vitest';
import { ga4, outDir, root, run, runCli, scenario, site } from './cli-helpers.ts';

test('wait: { hit } holds the next step until the delayed GA4 page_view is recorded', async () => {
  const r = await run('wait-hit');
  expect(r.code, r.stderr).toBe(0);
  const [pageView] = ga4(r.records!.hits, 'page_view');
  const click = r.records!.steps.find((s) => s.label === 'click-2')!;
  expect(pageView!.t).toBeLessThan(click.startedAt);
}, 90_000);

test.each([
  ['wait-hit-consent', 50],
  ['wait-hit-consent-wide', 200],
])('H150: %s keeps the page view before consent beyond its grace window', async (name, grace) => {
  const r = await run(name);
  expect(r.code, r.stderr).toBe(0);
  const [pageView] = ga4(r.records!.hits, 'page_view');
  const consent = r.records!.consentEpochs.find((epoch) => epoch.label === 'granted');
  expect(consent).toBeDefined();
  expect(consent!.startT - pageView!.t).toBeGreaterThan(grace);
}, 90_000);

test('wait: { hit } that times out exits 1 and names the hit and the limit, never a URL or query', async () => {
  // The start URL has a query, so the message can only lack it by design.
  expect(readFileSync(scenario('wait-hit-timeout'), 'utf8')).toContain('?delay=5000');
  const r = await run('wait-hit-timeout');
  expect(r.code).toBe(1);
  expect(r.stderr).toContain('step "wait-1": no hit ga4 page_view within 1s');
  expect(r.stderr).not.toMatch(/delay=|\?/);
}, 90_000);

test('a wait that times out for another reason still exits 2', async () => {
  const r = await run('wait-url-timeout');
  expect(r.code).toBe(2);
}, 90_000);

const failureOf = (stdout: string) => JSON.parse(stdout) as { error: { reason: string; step?: string; wait?: unknown }; record?: string };

test('J160-1: --json prints the reason, step, wait and record of a hit wait that never fires', async () => {
  const r = await run('wait-hit-purchase-timeout');
  expect(r.code).toBe(1);
  expect(failureOf(r.stdout)).toEqual({
    error: { reason: 'hitWaitTimeout', step: 'wait-1', wait: { vendor: ['ga4'], event: ['purchase'], host: ['www.google-analytics.com'], timeoutMs: 1000 } },
    record: expect.stringMatching(/\.jsonl$/),
  });
  expect(r.stderr).toContain('step "wait-1": no hit ga4 purchase www.google-analytics.com within 1s');
}, 90_000);

test('J160-3: the stdout of a failed hit wait and of a failed click holds no URL, page path or identity value', async () => {
  const waited = await run('wait-hit-purchase-timeout');
  const clicked = await run('click-missing');
  expect(clicked.code).toBe(2);
  expect(failureOf(clicked.stdout).error).toEqual({ reason: 'stepFailed', step: 'click-1' });
  const written = failureOf(waited.stdout).record!;
  const record = await readRun(written);
  const email = record.run.identity?.email;
  expect(email, 'the record holds a fake identity to look for').toBeTruthy();
  for (const stdout of [waited.stdout, clicked.stdout]) {
    expect(stdout).not.toContain('http');
    expect(stdout).not.toContain('delayed-hit');
    expect(stdout).not.toContain('fake-tee');
    expect(stdout).not.toContain(email!);
  }
}, 120_000);

test('J160-2: a suite cell for the timed-out hit wait carries the same error, and the text names the reason and step', async () => {
  const suiteArgs = ['suite', join(root, 'e2e/suites/hit-timeout'), '--site', site.url, '--out', join(outDir, 'suite-runs')];
  const json = await runCli([...suiteArgs, '--json']);
  expect(json.code).toBe(1);
  const manifest = JSON.parse(json.stdout) as { id: string; cells: { status: string; exitCode: number; error?: unknown }[] };
  const error = { reason: 'hitWaitTimeout', step: 'wait-1', wait: { vendor: ['ga4'], event: ['purchase'], host: ['www.google-analytics.com'], timeoutMs: 1000 } };
  expect(manifest.cells).toMatchObject([{ status: 'error', exitCode: 1, error }]);
  const onDisk = JSON.parse(readFileSync(join(outDir, 'suite-runs', manifest.id, 'suite.json'), 'utf8')) as typeof manifest;
  expect(onDisk.cells[0]!.error).toEqual(error);
  const text = await runCli(suiteArgs);
  expect(text.stdout).toContain('ERROR (exit 1, hitWaitTimeout at wait-1)');
}, 120_000);
