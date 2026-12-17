import { describe, expect, test } from 'vitest';
import { isFirstPartyHost, isServerHostPattern, isSpecificServerHost } from './hosts.ts';

describe('isSpecificServerHost', () => {
  test.each(['*.police.uk', '*.uk.com', '*.fly.dev', '*.onrender.com', '*.s3.amazonaws.com', '*.foo.kawasaki.jp', '*.kawasaki.jp', '*.compute.amazonaws.com'])('rejects %s, a public suffix the old rule missed', (pattern) => {
    expect(isSpecificServerHost(pattern)).toBe(false);
  });

  test.each(['*.abc.de', '*.xyz.io', '*.city.kawasaki.jp'])('accepts %s, which is not a public suffix', (pattern) => {
    expect(isSpecificServerHost(pattern)).toBe(true);
  });

  test.each([
    'myshopify.com',
    'github.io',
    'herokuapp.com',
    'vercel.app',
    'netlify.app',
    'pages.dev',
    'workers.dev',
    'web.app',
    'firebaseapp.com',
    'blogspot.com',
    'wordpress.com',
    'wixsite.com',
    'azurewebsites.net',
    'cloudfront.net',
    'appspot.com',
    'co.kr',
    'com.au',
    'co.uk',
    'com',
  ])('rejects *.%s', (suffix) => {
    expect(isSpecificServerHost(`*.${suffix}`)).toBe(false);
  });

  test.each(['*.shop.example.com', '*.sgtm.example.com', 'sgtm.example.com', 'localhost', '127.0.0.1', '::1'])('accepts %s', (pattern) => {
    expect(isSpecificServerHost(pattern)).toBe(true);
  });

  test('accepts an exact host on a shared suffix, and a wildcard under one', () => {
    expect(isSpecificServerHost('sgtm.wordpress.com')).toBe(true);
    expect(isSpecificServerHost('*.shop.myshopify.com')).toBe(true);
  });

  test('still rejects vendor hosts', () => {
    expect(isSpecificServerHost('*.google-analytics.com')).toBe(false);
  });
});

describe('isFirstPartyHost', () => {
  test.each([
    ['www.shop.example', 'www.shop.example', true],
    ['sgtm.shop.example', 'www.shop.example', true],
    ['shop.example', 'www.shop.example', true],
    ['tracker.example', 'www.shop.example', false],
    ['shop.example.tracker.example', 'www.shop.example', false],
    ['localhost', 'localhost', true],
    ['127.0.0.1', 'localhost', false],
    ['anything.example', '', false],
  ])('%s on site %s is %s', (host, site, expected) => {
    expect(isFirstPartyHost(host, site)).toBe(expected);
  });

  test('a listed host or wildcard is first party', () => {
    expect(isFirstPartyHost('tracker.example', 'www.shop.example', ['tracker.example'])).toBe(true);
    expect(isFirstPartyHost('a.cdn.example', 'www.shop.example', ['*.cdn.example'])).toBe(true);
    expect(isFirstPartyHost('a.cdn.example', 'www.shop.example', ['cdn.example'])).toBe(false);
  });
});

describe('isSpecificServerHost with the vendor domain table', () => {
  test.each([
    'google-analytics.com', 'analytics.google.com', 'googletagmanager.com', 'doubleclick.net', 'googleadservices.com', 'googlesyndication.com',
    'google.com', 'facebook.com', 'facebook.net', 'pinterest.com', 'www.googletagmanager.com', 'connect.facebook.net', 'www.google-analytics.com',
    'region1.analytics.google.com', 'stats.g.doubleclick.net', 'www.googleadservices.com', 'pagead2.googlesyndication.com', 'www.google.com',
    'www.facebook.com', 'ct.pinterest.com',
  ])('refuses %s', (pattern) => {
    expect(isSpecificServerHost(pattern)).toBe(false);
  });

  test.each(['s.pinimg.com', '*.pinimg.com', 'snap.licdn.com', 'www.redditstatic.com'])('accepts %s, a library host that is not marked', (pattern) => {
    expect(isSpecificServerHost(pattern)).toBe(true);
  });
});

describe('serverHosts entries with a path prefix', () => {
  test.each(['shop.example/path', '*.shop.example/path', '127.0.0.1/a/b'])('isServerHostPattern accepts %s', (entry) => {
    expect(isServerHostPattern(entry)).toBe(true);
  });

  test.each(['shop.example/', 'shop.example/a/', 'shop.example/*', 'shop.example/a?b', 'shop.example/a#b', 'shop.example/./a', 'shop.example/../a', 'shop.example/a b', 'shop.example//a', 'shop.example/a/b/c/d/e'])(
    'isServerHostPattern refuses %s',
    (entry) => {
      expect(isServerHostPattern('shop.example/a')).toBe(true);
      expect(isServerHostPattern(entry)).toBe(false);
    },
  );

  test.each(['www.google-analytics.com/path', '*.com/path'])('isSpecificServerHost refuses %s', (entry) => {
    expect(isSpecificServerHost('sgtm.shop.example/path')).toBe(true);
    expect(isSpecificServerHost(entry)).toBe(false);
  });
});
