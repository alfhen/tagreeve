import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { allowPathMatcher, blockedText, isWriteMethod, maskedLocation, PLAYWRIGHT_DISABLED_FEATURES, readOnlyLaunchArg, redirectKeepsWrite, initiatedBySite } from './read-only.ts';

test('only GET, HEAD and OPTIONS are not writes', () => {
  expect(['GET', 'head', 'OPTIONS'].map(isWriteMethod)).toEqual([false, false, false]);
  expect(['POST', 'PUT', 'PATCH', 'DELETE'].map(isWriteMethod)).toEqual([true, true, true, true]);
});

test('a readOnlyAllow glob matches a whole path, with * for any run of characters', () => {
  const allowed = allowPathMatcher(['/cart/add.js', '/api/cart/*']);
  expect(['/cart/add.js', '/api/cart/lines/1'].map(allowed)).toEqual([true, true]);
  expect(['/cart/add.json', '/x/cart/add.js', '/api/cart'].map(allowed)).toEqual([false, false, false]);
  expect(allowPathMatcher(undefined)('/cart/add.js')).toBe(false);
});

test('a redirect keeps a write method on 307 and 308, never on 303, and on 301 and 302 only when the method is not POST', () => {
  expect([307, 308].map((s) => redirectKeepsWrite(s, 'POST'))).toEqual([true, true]);
  expect(redirectKeepsWrite(303, 'POST')).toBe(false);
  expect([301, 302].map((s) => redirectKeepsWrite(s, 'POST'))).toEqual([false, false]);
  expect([301, 302].map((s) => redirectKeepsWrite(s, 'PUT'))).toEqual([true, true]);
  expect(redirectKeepsWrite(307, 'GET')).toBe(false);
  expect([300, 304, 305].map((s) => redirectKeepsWrite(s, 'PUT'))).toEqual([false, false, false]);
});

test('a block message has the method, the host and the masked path, and never a query or a port', () => {
  expect(blockedText('post', 'http://localhost:3000/contact/send?email=a@b.test#x')).toBe('POST localhost/contact/send');
  expect(blockedText('POST', 'http://127.0.0.1:3000/read-only/receive')).toBe('POST 127.0.0.1/read-only/receive');
  expect(maskedLocation('https://forms.example.com/u/1234567890123456/send').path).toBe('/u/(hidden)/send');
  expect(maskedLocation('not a url')).toEqual({ host: '(hidden)', path: '' });
});

// O160-4: a second --disable-features replaces Playwright's list, so ours must hold the whole list of the pinned playwright-core.
test("the read-only launch argument is Playwright's disabled-feature list plus IsolateSandboxedIframes", () => {
  const require = createRequire(import.meta.url);
  const playwrightCore = require.resolve('playwright-core/package.json', { paths: [dirname(require.resolve('playwright/package.json'))] });
  const bundle = readFileSync(join(dirname(playwrightCore), 'lib', 'coreBundle.js'), 'utf8');
  const literal = /disabledFeatures = \[([\s\S]*?)\]\.filter\(Boolean\)/.exec(bundle)?.[1];
  expect(literal, 'the list is where the pinned playwright-core keeps it').toBeDefined();
  const pinned = [...literal!.matchAll(/"([A-Za-z]+)"/g)].map((m) => m[1]);
  expect(PLAYWRIGHT_DISABLED_FEATURES).toEqual(pinned);
  expect(pinned).toContain('ThirdPartyStoragePartitioning');
  expect(readOnlyLaunchArg()).toBe(`--disable-features=${pinned.join(',')},IsolateSandboxedIframes`);
});

const siteOrigin = 'http://shop.example.test:8080';
test('a null Origin counts as the site only when the browser says the request is same-origin', () => {
  expect(initiatedBySite({ origin: siteOrigin }, siteOrigin)).toBe(true);
  expect(initiatedBySite({ origin: 'null', 'sec-fetch-site': 'same-origin' }, siteOrigin)).toBe(true);
  expect(initiatedBySite({ origin: 'null', 'sec-fetch-site': 'cross-site' }, siteOrigin)).toBe(false);
  expect(initiatedBySite({ origin: 'null' }, siteOrigin)).toBe(false);
  expect(initiatedBySite({ origin: 'http://127.0.0.1:9', 'sec-fetch-site': 'same-origin' }, siteOrigin)).toBe(false);
  expect(initiatedBySite({}, siteOrigin)).toBe(false);
});
