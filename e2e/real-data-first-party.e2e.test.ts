import { expect, test } from 'vitest';
import { run, site } from './cli-helpers.ts';

const hash = '5b1c7e9a3d5f7b9d1e3a5c7f9b1d3e5a7c9f1b3d5e7a9c1f3b5d7e9a1c3f5b7d';

test('a JSON body field sent to the shop is marked first party and a third-party image is not', async () => {
  const r = await run('real-data-first-party');
  const requests = r.records!.requests;
  const own = requests.find((q) => q.url.startsWith(site.url) && q.postData?.includes(`"page_url":"${hash}"`));
  const third = requests.find((q) => q.url.startsWith(site.thirdPartyUrl) && q.url.includes(hash));
  expect(own).toBeDefined();
  expect(third).toBeDefined();

  const summary = JSON.parse(r.stdout) as { results: { expectation: string; pass: boolean; message: string }[] };
  const check = summary.results.find((x) => x.expectation === 'builtin: possibleRealData')!;
  expect(check.pass).toBe(false);
  const own_host = new URL(site.url).hostname;
  const third_host = new URL(site.thirdPartyUrl).hostname;
  expect(check.message).toContain(`page_url at ${own_host} x1 (first party)`);
  expect(check.message).toContain(`hx at ${third_host} x1`);
  expect(check.message).not.toContain(`hx at ${third_host} x1 (first party)`);
  expect(check.message.endsWith('. A value sent to a first-party host may come from the landing URL.')).toBe(true);
  expect(check.message).not.toContain(hash);
  expect(r.stdout).not.toContain(hash);
}, 90_000);
