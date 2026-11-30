import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startFixtureSite, type FixtureSite } from './index.ts';

let site: FixtureSite;

beforeAll(async () => {
  site = await startFixtureSite();
});

afterAll(async () => {
  await site.close();
});

test('/consent-first-click is served with its own banner and no shared scripts', async () => {
  const res = await fetch(`${site.url}/consent-first-click`);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain('id="pw-first-banner"');
  expect(html).toContain('id="accept"');
  expect(html).not.toContain('/assets/banner.js');
  expect(html).not.toContain('/assets/site.js');
  expect(html).toContain('G-PWTEST0001');
});

test('the rule starts optIn with a plain click on #accept', () => {
  const file = new URL('../rules/first-click.json', import.meta.url);
  const rules = (JSON.parse(readFileSync(file, 'utf8')) as { autoconsent: { optIn: unknown[] }[] }).autoconsent;
  expect(rules[0]!.optIn[0]).toEqual({ click: '#accept' });
});

test('/consent-busy-click has a banner whose accept handler spins', async () => {
  const res = await fetch(`${site.url}/consent-busy-click`);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain('id="pw-first-banner"');
  expect(html).toContain('id="accept"');
  expect(html).toContain('< 6000');
});
