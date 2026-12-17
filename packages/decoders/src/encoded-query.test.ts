import { describe, expect, test } from 'vitest';
import { decodeBase64Text } from './base64.ts';
import { encodedQueryValues } from './index.ts';

const b64 = (text: string) => Buffer.from(text).toString('base64');
const q = (value: string) => encodeURIComponent(value);

describe('encodedQueryValues', () => {
  test('returns an encoded JSON object with its name, kind and text', () => {
    const json = JSON.stringify({ event_name: 'PageView' });
    expect(decodeBase64Text(b64(json))).toBe(json);
    expect(encodedQueryValues(`https://shop.example/s?a=${q(b64(json))}`)).toEqual([{ name: 'a', kind: 'json', text: json }]);
  });

  test('returns an encoded path with a query as a path', () => {
    expect(encodedQueryValues(`https://sgtm.example.invalid/pwloader?k=${q(b64('/g/collect?v=2'))}`)).toEqual([{ name: 'k', kind: 'path', text: '/g/collect?v=2' }]);
  });

  test('returns both when a URL holds both', () => {
    const json = '{"x":1}';
    const found = encodedQueryValues(`https://shop.example/p?a=${q(b64(json))}&k=${q(b64('/data?v=2'))}`);
    expect(found).toEqual([
      { name: 'a', kind: 'json', text: json },
      { name: 'k', kind: 'path', text: '/data?v=2' },
    ]);
  });

  test.each([
    ['a plain value', 'shoes'],
    ['a base64 path with no query', b64('/g/collect')],
    ['base64 of a JSON array', b64('[1,2]')],
    ['base64 of binary data', Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x81, 0xc3, 0x28, 0xa0]).toString('base64')],
  ])('returns nothing for %s', (_name, value) => {
    const decoded = decodeBase64Text(value);
    if (_name === 'a plain value') expect(decoded).toBeUndefined();
    if (_name === 'a base64 path with no query') expect(decoded).toBe('/g/collect');
    if (_name === 'base64 of a JSON array') expect(decoded).toBe('[1,2]');
    if (_name === 'base64 of binary data') expect(decoded).toBeUndefined();
    expect(encodedQueryValues(`https://shop.example/s?a=${q(value)}`)).toEqual([]);
  });

  test('returns nothing for an invalid URL and does not throw', () => {
    expect(() => new URL('not a url')).toThrow();
    expect(encodedQueryValues('not a url')).toEqual([]);
  });
});
