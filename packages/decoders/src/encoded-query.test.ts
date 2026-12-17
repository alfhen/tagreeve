import { describe, expect, test } from 'vitest';
import { newId, type Request } from '@tagreeve/core';
import { decodeBase64Text } from './base64.ts';
import { decodeRequest, encodedQueryValues, unwrapStapeLoader } from './index.ts';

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

const latin1 = (text: string) => Buffer.from(text, 'latin1');
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
const std = (bytes: Buffer) => bytes.toString('base64');
const urlSafe = (bytes: Buffer) => bytes.toString('base64url');

function req(url: string): Request {
  return {
    type: 'request',
    id: newId('request'),
    runId: newId('run'),
    stepId: null,
    t: 1_800_000_000_000,
    method: 'GET',
    url,
    resourceType: 'image',
    frameUrl: 'http://localhost:3000/',
    initiator: null,
    headers: {},
    postData: null,
    outcome: 'stubbed',
  };
}

function notUtf8(bytes: Buffer): void {
  expect(() => strictUtf8.decode(bytes)).toThrow();
  expect(decodeBase64Text(std(bytes))).toBeUndefined();
}

describe('Latin-1 payloads', () => {
  const plain = '{"pw_key":"café"}';
  const c1text = `{"pw_key":"a${String.fromCharCode(0x92)}b é"}`;

  test.each([
    ['a plain object', plain],
    ['an object whose base64 holds + or /', `{"pw_key":"café ÿÿ ~~~ ???","k":"éé>>>"}`],
    ['an object with U+0092', c1text],
  ])('%s is read with its exact text, in standard and url-safe base64', (_n, text) => {
    const bytes = latin1(text);
    notUtf8(bytes);
    if (_n.includes('+ or /')) expect(std(bytes)).toMatch(/[+/]/);
    for (const value of [std(bytes), std(bytes).replace(/=+$/, ''), urlSafe(bytes)]) {
      expect(encodedQueryValues(`https://shop.example/x?a=${q(value)}`)).toEqual([{ name: 'a', kind: 'json', text }]);
    }
  });

  test('a UTF-8 object with U+FFFD is read with its field names', () => {
    const text = '{"pw_key":"a\ufffdb","other":"x"}';
    const bytes = Buffer.from(text);
    expect(decodeBase64Text(std(bytes))).toBeUndefined();
    const found = encodedQueryValues(`https://shop.example/x?a=${q(std(bytes))}`);
    expect(found).toHaveLength(1);
    expect(found[0]!.kind).toBe('json');
    expect(Object.keys(JSON.parse(found[0]!.text) as object)).toEqual(['pw_key', 'other']);
  });

  const full = (extra: Record<string, unknown> = {}, meta: Record<string, unknown> | undefined = { pixel_id: '100000000000001' }) =>
    latin1(JSON.stringify({ event_name: 'ViewContent', event_id: 'pw-latin-event-1', page_location: 'http://localhost:3000/?q=café', ...(meta ? { meta_data: meta } : {}), ...extra }));

  test('a Latin-1 payload with the four fields is one meta-sgtm hit', () => {
    const bytes = full();
    notUtf8(bytes);
    const hits = decodeRequest(req(`https://shop.example/s?a=${q(std(bytes))}`));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.vendor).toBe('meta-sgtm');
    expect(hits[0]!.event).toBe('ViewContent');
  });

  test.each([
    ['no pixel_id', full({}, {}), 'a'],
    ['the parameter b', full(), 'b'],
  ])('near miss, %s: no hit, still a JSON value', (_n, bytes, param) => {
    notUtf8(bytes);
    const url = `https://shop.example/s?${param}=${q(std(bytes))}`;
    expect(decodeRequest(req(url))).toEqual([]);
    const found = encodedQueryValues(url);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ name: param, kind: 'json' });
  });

  test.each([
    ['bytes that are not UTF-8', Buffer.from('fffe008081c328a0', 'hex')],
    ['the same bytes after a brace', Buffer.concat([Buffer.from('7b', 'hex'), Buffer.from('fffe008081c328a0', 'hex')])],
    ['a Latin-1 array', latin1('[{"pw_key":"café"}]')],
    ['a Latin-1 string', latin1('"café"')],
    ['a Latin-1 path', latin1('/x/é?z=1')],
  ])('%s gives nothing', (_n, bytes) => {
    const value = std(bytes);
    expect(Buffer.from(value, 'base64').equals(bytes)).toBe(true);
    expect(() => strictUtf8.decode(bytes)).toThrow();
    expect(decodeBase64Text(value)).toBeUndefined();
    expect(encodedQueryValues(`https://shop.example/x?a=${q(value)}`)).toEqual([]);
  });

  test('a value read as UTF-8 is not read a second time', () => {
    const bytes = Buffer.from('{"x":"café"}');
    expect(bytes.includes(Buffer.from('c3a9', 'hex'))).toBe(true);
    expect(encodedQueryValues(`https://shop.example/x?a=${q(std(bytes))}`)).toEqual([{ name: 'a', kind: 'json', text: '{"x":"café"}' }]);
  });

  test('decodeBase64Text, the Data Client and the custom loader still do not read Latin-1', () => {
    const obj = '{"event_name":"purchase","note":"café"}';
    const bytes = latin1(obj);
    notUtf8(bytes);
    expect(decodeBase64Text(std(latin1(plain)))).toBeUndefined();
    expect(decodeBase64Text(std(Buffer.from('{"a":"\ufffd"}')))).toBeUndefined();
    expect(decodeRequest(req(`https://shop.example/data?dtdc=${q(std(bytes))}`))).toEqual([]);
    const ok = decodeRequest(req(`https://shop.example/data?dtdc=${q(b64(obj))}`));
    expect(ok).toHaveLength(1);
    expect(ok[0]!.vendor).toBe('sgtm');
    expect(ok[0]!.event).toBe('purchase');

    const pathBytes = latin1('/data?v=2&event=page_view&x=é');
    notUtf8(pathBytes);
    expect(unwrapStapeLoader(req(`https://sgtm.example.invalid/pwloader?k=${q(std(pathBytes))}`))).toBeUndefined();
    expect(unwrapStapeLoader(req(`https://sgtm.example.invalid/pwloader?k=${q(b64('/data?v=2&event=page_view&x=e'))}`))).toBeDefined();
  });
});
