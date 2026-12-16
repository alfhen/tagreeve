import { describe, expect, test } from 'vitest';
import { trackerList, trackerVendorKeys, vendorKeys, vendorsOfHost } from './index.ts';
import { refusedServerHostDomains, vendorDomains } from './vendor-hosts.ts';

describe('vendorsOfHost', () => {
  test.each([
    ['www.google-analytics.com', ['ga4']],
    ['www.googletagmanager.com', ['ga4', 'google-ads']],
    ['s.pinimg.com', ['pinterest']],
    ['snap.licdn.com', ['linkedin']],
    ['www.redditstatic.com', ['reddit']],
    ['bat.bing.com', ['microsoft-uet']],
    ['connect.facebook.net', ['meta', 'meta-gateway']],
    ['www.facebook.com', ['meta']],
    ['shop.example', []],
    ['notpinimg.com', []],
    ['notfacebook.net', []],
  ])('%s', (host, vendors) => {
    expect(vendorsOfHost(host, trackerList)).toEqual(vendors);
  });

  test('the www.facebook.com and notfacebook.net inputs are not under facebook.net', () => {
    expect('www.facebook.com'.endsWith('.facebook.net')).toBe(false);
    expect('notfacebook.net'.endsWith('.facebook.net')).toBe(false);
  });

  test('a tracker list entry adds its host', () => {
    const list = [{ vendor: 'fixture-vendor', host: 'blocked.localhost', source: 'https://vendor.example/docs' }];
    expect(vendorsOfHost('blocked.localhost', list)).toEqual(['fixture-vendor']);
    expect(vendorsOfHost('blocked.localhost', trackerList)).toEqual([]);
  });

  test('the path does not matter, so a host listed with paths still matches', () => {
    expect(trackerList.find((e) => e.host === 'bat.bing.com')?.paths).toEqual(['/action/0']);
    expect(vendorsOfHost('bat.bing.com', trackerList)).toEqual(['microsoft-uet']);
  });

  test('every vendor key of the domain table is a known key', () => {
    const known = new Set([...vendorKeys, ...trackerVendorKeys]);
    for (const { domain, vendors } of vendorDomains) {
      for (const v of vendors) expect(known.has(v), `${domain}: ${v}`).toBe(true);
    }
  });

  test('refusedServerHostDomains keeps its list', () => {
    expect(refusedServerHostDomains).toEqual([
      'google-analytics.com', 'analytics.google.com', 'googletagmanager.com', 'doubleclick.net', 'googleadservices.com',
      'googlesyndication.com', 'google.com', 'facebook.com', 'facebook.net', 'pinterest.com',
    ]);
  });
});
