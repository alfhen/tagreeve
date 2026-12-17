import { describe, expect, test } from 'vitest';
import { isServerContainerRequest, isServerHostUrl, parseServerHostEntry, serverHostEntryFor } from './server-hosts.ts';

describe('parseServerHostEntry', () => {
  test('splits a host and a prefix', () => {
    expect(parseServerHostEntry('shop.example/path')).toEqual({ host: 'shop.example', prefix: '/path' });
    expect(parseServerHostEntry('127.0.0.1/a/b')).toEqual({ host: '127.0.0.1', prefix: '/a/b' });
    expect(parseServerHostEntry('::1/pw')).toEqual({ host: '::1', prefix: '/pw' });
  });

  test('a bare entry has no prefix', () => {
    expect(parseServerHostEntry('sgtm.shop.example')).toEqual({ host: 'sgtm.shop.example', prefix: undefined });
  });

  test('accepts four segments and a wildcard host', () => {
    expect(parseServerHostEntry('shop.example/a/b/c/d')).toEqual({ host: 'shop.example', prefix: '/a/b/c/d' });
    expect(parseServerHostEntry('*.shop.example/path')).toEqual({ host: '*.shop.example', prefix: '/path' });
  });

  test.each(['shop.example/', 'shop.example/a/', 'shop.example/*', 'shop.example/a?b', 'shop.example/a#b', 'shop.example/./a', 'shop.example/../a', 'shop.example/a b', 'shop.example//a', 'shop.example/a/b/c/d/e', '/a', ''])(
    'refuses %j',
    (entry) => {
      expect(parseServerHostEntry('shop.example/a')).toBeDefined();
      expect(parseServerHostEntry('shop.example/a/b/c/d')).toBeDefined();
      expect(parseServerHostEntry(entry)).toBeUndefined();
    },
  );
});

describe('isServerHostUrl', () => {
  const hosts = ['shop.example/path'];

  test.each(['https://shop.example/path', 'https://shop.example/path/g/collect', 'https://SHOP.example/path'])('holds for %s', (url) => {
    expect(isServerHostUrl(url, hosts)).toBe(true);
  });

  test('holds for an IPv6 loopback host with a prefix', () => {
    expect(isServerHostUrl('http://[::1]:4000/pw/g', ['::1/pw'])).toBe(true);
    expect(isServerHostUrl('http://[::1]:4000/other', ['::1/pw'])).toBe(false);
  });

  test.each([
    ['https://shop.example/pathx', 'https://shop.example/path'],
    ['https://shop.example/Path/g', 'https://shop.example/path/g'],
    ['https://shop.example/cart/add.js', 'https://shop.example/path/add.js'],
    ['https://other.example/path', 'https://shop.example/path'],
  ])('does not hold for %s', (url, near) => {
    expect(isServerHostUrl(near, hosts)).toBe(true);
    expect(isServerHostUrl(url, hosts)).toBe(false);
  });

  test('a bare entry matches every path, and a bad URL matches nothing', () => {
    expect(isServerHostUrl('https://shop.example/cart/add.js', ['shop.example'])).toBe(true);
    expect(isServerHostUrl('not a url', ['shop.example'])).toBe(false);
  });
});

describe('serverHostEntryFor', () => {
  test('returns the entry with the longest matching prefix', () => {
    expect(serverHostEntryFor('https://shop.example/a/b/c', ['shop.example/a', 'shop.example/a/b'])).toEqual({ host: 'shop.example', prefix: '/a/b' });
  });

  test('returns undefined for another host', () => {
    expect(serverHostEntryFor('https://shop.example/a', ['shop.example/a', 'shop.example/a/b'])).toBeDefined();
    expect(serverHostEntryFor('https://other.example/a', ['shop.example/a', 'shop.example/a/b'])).toBeUndefined();
  });

  test('a prefixed entry beats a bare one', () => {
    expect(serverHostEntryFor('https://shop.example/a/x', ['shop.example', 'shop.example/a'])?.prefix).toBe('/a');
    expect(serverHostEntryFor('https://shop.example/b', ['shop.example', 'shop.example/a'])?.prefix).toBeUndefined();
  });
});

describe('isServerContainerRequest', () => {
  test('holds only under the prefix', () => {
    const hosts = ['shop.example/path'];
    expect(isServerContainerRequest({ url: 'https://shop.example/path/g/collect', resourceType: 'fetch' }, hosts)).toBe(true);
    expect(isServerContainerRequest({ url: 'https://shop.example/cart/add.js', resourceType: 'fetch' }, hosts)).toBe(false);
  });
});
