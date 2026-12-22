import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { ga4, run, scenario } from './cli-helpers.ts';

test('wait: { hit } holds the next step until the delayed GA4 page_view is recorded', async () => {
  const r = await run('wait-hit');
  expect(r.code, r.stderr).toBe(0);
  const [pageView] = ga4(r.records!.hits, 'page_view');
  const click = r.records!.steps.find((s) => s.label === 'click-2')!;
  expect(pageView!.t).toBeLessThan(click.startedAt);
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
