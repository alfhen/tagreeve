import { describe, expect, test } from 'vitest';
import type { Request } from '@tagreeve/core';
import { unwrapStapeLoader } from '@tagreeve/decoders';
import { containerPathFor } from './loader-path.ts';

const b64 = (text: string) => Buffer.from(text).toString('base64');
const loader = (inner: string, extra = '') => `https://sgtm.example.invalid/pwloader?k=${encodeURIComponent(b64(inner))}${extra}`;

describe('containerPathFor', () => {
  test('unwraps a /g/collect loader to its decoded path and query', () => {
    expect(containerPathFor(loader('/g/collect?v=2&tid=G-PWTEST0001'))).toEqual({ pathAndQuery: '/g/collect?v=2&tid=G-PWTEST0001', unwrapped: true });
  });

  test('unwraps a /data loader', () => {
    expect(containerPathFor(loader('/data?v=2&tid=G-PWTEST0001'))).toEqual({ pathAndQuery: '/data?v=2&tid=G-PWTEST0001', unwrapped: true });
  });

  test.each(['https://sgtm.example.invalid/pwpath/pwloader', 'https://sgtm.example.invalid/a/b/pwloader'])('unwraps a loader under a path prefix: %s', (base) => {
    const wrap = (inner: string) => `${base}?k=${encodeURIComponent(b64(inner))}`;
    expect(containerPathFor(wrap('/g/collect?x=1'))).toEqual({ pathAndQuery: '/g/collect?x=1', unwrapped: true });
    expect(containerPathFor(wrap('/data?x=1'))).toEqual({ pathAndQuery: '/data?x=1', unwrapped: true });
    const other = wrap('/s?v=2');
    const live = new URL(other);
    expect(containerPathFor(other)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
  });

  test('sends a direct /g/collect request with an encoded path value unchanged', () => {
    const url = `https://sgtm.example.invalid/g/collect?v=2&tid=G-PWTEST0001&ep.payload=${encodeURIComponent(b64('/data?event=purchase'))}`;
    const live = new URL(url);
    expect(containerPathFor(url)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
  });

  test('sends a POST whose body is a Data Tag hit to /data unchanged, as the hit registry reads it', () => {
    const url = `https://sgtm.example.invalid/data?k=${encodeURIComponent(b64('/g/collect?v=2&tid=G-PWTEST0001'))}`;
    const live = new URL(url);
    const body = JSON.stringify({ event_name: 'purchase', page_location: 'https://shop.example.invalid/' });
    expect(containerPathFor(url, 'POST', body)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
    expect(containerPathFor(url, 'POST', '')).toEqual({ pathAndQuery: '/g/collect?v=2&tid=G-PWTEST0001', unwrapped: true });
  });

  test('keeps no other query parameter', () => {
    expect(containerPathFor(loader('/g/collect?v=2&tid=G-PWTEST0001', '&x=1'))).toEqual({ pathAndQuery: '/g/collect?v=2&tid=G-PWTEST0001', unwrapped: true });
  });

  test.each(['/s?v=2', '/g/collect/extra?v=2'])('sends a loader that decodes to %s unchanged', (inner) => {
    const url = loader(inner);
    const live = new URL(url);
    expect(containerPathFor(url)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
  });

  test('sends a URL with two decodable values unchanged', () => {
    const url = `https://sgtm.example.invalid/pwloader?k=${encodeURIComponent(b64('/g/collect?v=2'))}&j=${encodeURIComponent(b64('/data?v=2'))}`;
    const live = new URL(url);
    expect(containerPathFor(url)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
  });

  test('sends a Meta web tag request with the prefix removed when serverHosts names it, and as sent when none does', () => {
    const payload = b64(JSON.stringify({ event_name: 'PageView', event_id: 'evt-12345678', meta_data: { pixel_id: '100000000000001' } }));
    const url = `https://shop.example/path/s?a=${payload}`;
    expect(containerPathFor(url, 'GET', null, ['shop.example/path'])).toEqual({ pathAndQuery: `/s?a=${payload}`, unwrapped: false });
    expect(containerPathFor(url, 'GET', null, [])).toEqual({ pathAndQuery: `/path/s?a=${payload}`, unwrapped: false });
  });

  test('sends a plain request unchanged', () => {
    expect(containerPathFor('https://sgtm.example.invalid/g/collect?v=2')).toEqual({ pathAndQuery: '/g/collect?v=2', unwrapped: false });
  });

  test('does not throw on a bad URL', () => {
    expect(containerPathFor('not a url').unwrapped).toBe(false);
  });
});

describe('containerPathFor with serverHosts', () => {
  const key = (inner: string) => encodeURIComponent(b64(inner));
  const shop = ['shop.example/path'];
  const dataTagBody = JSON.stringify({ event_name: 'purchase', page_location: 'https://shop.example/' });

  test('strips the prefix from a plain request, and a bare prefix is the root', () => {
    expect(containerPathFor('https://shop.example/path/g/collect?v=2', 'GET', null, shop)).toEqual({ pathAndQuery: '/g/collect?v=2', unwrapped: false });
    expect(containerPathFor('https://shop.example/path', 'GET', null, shop).pathAndQuery).toBe('/');
  });

  test('strips the longest matching prefix', () => {
    expect(containerPathFor('https://shop.example/a/b/c?x=1', 'GET', null, ['shop.example/a', 'shop.example/a/b']).pathAndQuery).toBe('/c?x=1');
  });

  test('unwraps a loader under the prefix first', () => {
    const url = `https://shop.example/path/pwloader?k=${key('/g/collect?x=1')}`;
    expect(containerPathFor(url, 'GET', null, shop)).toEqual({ pathAndQuery: '/g/collect?x=1', unwrapped: true });
  });

  test('a loader value that is not a client path goes with the prefix stripped', () => {
    for (const inner of ['/not-a-client', '/path/g/collect']) {
      const k = key(inner);
      expect(containerPathFor(`https://shop.example/path/pwloader?k=${k}`, 'GET', null, shop)).toEqual({ pathAndQuery: `/pwloader?k=${k}`, unwrapped: false });
    }
  });

  test.each([dataTagBody, ''])('a POST to /data under the prefix unwraps, and the hit registry decodes it too (body %j)', (body) => {
    const url = `https://shop.example/path/data?k=${key('/g/collect?v=2')}`;
    expect(unwrapStapeLoader({ url, method: 'POST', postData: body } as Request)).toBeDefined();
    expect(containerPathFor(url, 'POST', body, shop)).toEqual({ pathAndQuery: '/g/collect?v=2', unwrapped: true });
  });

  test('a bare entry keeps the path, as without serverHosts', () => {
    const k = key('/g/collect?v=2');
    expect(containerPathFor(`https://shop.example/data?k=${k}`, 'POST', dataTagBody, ['shop.example'])).toEqual({ pathAndQuery: `/data?k=${k}`, unwrapped: false });
    expect(containerPathFor(`https://shop.example/data?k=${k}`, 'POST', '', ['shop.example'])).toEqual({ pathAndQuery: '/g/collect?v=2', unwrapped: true });
  });
});
