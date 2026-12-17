import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { expect, test } from 'vitest';
import { outDir, runCli, scenario, site } from './cli-helpers.ts';

const PAYLOAD = Buffer.from(JSON.stringify({ pw_fake_key: 'pw-fake-value-0001' })).toString('base64');
const PATH = '/pwpath/t';
// The tracker list does not accept `localhost`, so the site is the loopback address.
const siteUrl = () => `http://127.0.0.1:${new URL(site.url).port}`;

test('the HTML report names the path and parameter, holds no value, and opens in a narrow window', async () => {
  const json = await runCli(['run', scenario('undecoded-payload'), '--site', siteUrl(), '--out', outDir, '--json']);
  expect(json.code).toBe(0);
  const summary = JSON.parse(json.stdout) as { path: string; flags: { kind: string; detail: string }[] };
  const records = json.records!;
  expect(records.flags.filter((f) => f.kind === 'undecodedPayload')).toHaveLength(1);
  expect(summary.flags).toEqual([
    {
      kind: 'undecodedPayload',
      detail: `127.0.0.1${PATH}: 1 request(s) with an encoded payload in "d" matched no decoder, so stub mode did not stub them. A tracker list entry for this path stubs them, and every other request to the path or under it (--tracker-list).`,
    },
  ]);
  const request = records.requests.find((r) => new URL(r.url).pathname === PATH)!;
  expect(Buffer.from(new URL(request.url).searchParams.get('d')!, 'base64').toString()).toContain('pw_fake_key');
  expect(Buffer.from(new URL(request.url).searchParams.get('d')!, 'base64').toString()).toContain('pw-fake-value-0001');

  const file = join(outDir, 'report-undecoded.html');
  const report = await runCli(['report', summary.path, '--html', file]);
  expect(report.code).toBe(0);
  const html = await readFile(file, 'utf8');
  const row = /<tr><td>undecodedPayload<\/td>.*?<\/tr>/.exec(html)![0];
  expect(row).toContain(`127.0.0.1${PATH}`);
  expect(row).toContain('in &quot;d&quot;');
  for (const leak of [PAYLOAD, encodeURIComponent(PAYLOAD), 'pw_fake_key', 'pw-fake-value-0001']) expect(html).not.toContain(leak);

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
    await page.goto(`file://${file}`);
    const item = page.locator('tr', { hasText: 'undecodedPayload' }).locator('details li');
    expect(await page.locator('tr', { hasText: 'undecodedPayload' }).locator('details').count()).toBe(1);
    expect(await item.isVisible()).toBe(false);
    await page.locator('tr', { hasText: 'undecodedPayload' }).locator('summary').click();
    expect(await item.isVisible()).toBe(true);
    const text = (await item.textContent())!;
    expect(text).toContain(PATH);
    expect(text).toContain('"d"');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const fits = await item.evaluate((el) => {
      const wrap = el.closest('.scroll')!;
      return el.getBoundingClientRect().right - wrap.getBoundingClientRect().left <= wrap.scrollWidth;
    });
    expect(fits).toBe(true);
  } finally {
    await browser.close();
  }
}, 240_000);
