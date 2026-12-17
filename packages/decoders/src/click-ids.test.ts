import { newId, type Request } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { clickIdsOf, decodeRequest, ga4ClickIds, googleAdsClickIds, metaCapiClickIds, metaClickIds } from './index.ts';

const G1 = 'TEST-GCLID-0001';
const G2 = 'TEST-GCLID-0002';
const FBP1 = 'fb.1.1700000000.TEST-FBP-0001';
const FBP2 = 'fb.1.1700000000.TEST-FBP-0002';
const FBC1 = 'fb.1.1700000000.TEST-FBC-0001';

function req(url: string, over: Partial<Request> = {}): Request {
  return {
    type: 'request',
    id: newId('request'),
    runId: newId('run'),
    stepId: null,
    t: 1_800_000_000_000,
    method: 'GET',
    url,
    resourceType: 'fetch',
    frameUrl: 'http://localhost:3000/',
    initiator: null,
    headers: {},
    postData: null,
    outcome: 'stubbed',
    ...over,
  };
}

const GA4 = 'https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001&cid=1111111111.2222222222';
const ADS = 'https://www.googleadservices.com/pagead/conversion/000000001/';
const META = 'https://www.facebook.com/tr/?id=100000000000001&ev=PageView';
const CAPI = 'https://graph.facebook.com/v21.0/100000000000001/events?access_token=pw-fixture-access-token';
const none = (entries: { gclid?: string; fbp?: string; fbc?: string }[]) => entries.every((e) => Object.values(e).every((v) => v === undefined));
const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('ga4', () => {
  test('a batch of two lines returns each gclid and lines up with decode', () => {
    const r = req(`${GA4}&en=page_view`, { method: 'POST', postData: `en=a&gclid=${G1}\nen=b&gclid=${G2}\n` });
    expect(r.postData).toContain(G1);
    expect(r.postData).toContain(G2);
    expect(decodeRequest(r)).toHaveLength(2);
    expect(ga4ClickIds(r)).toEqual([{ gclid: G1 }, { gclid: G2 }]);
    expect(clickIdsOf(r)).toEqual(ga4ClickIds(r));
    expect(clickIdsOf(r)).toHaveLength(decodeRequest(r).length);
  });

  test('the same batch behind the Stape custom loader gives the same entries', () => {
    const real = '/g/collect?v=2&tid=G-PWTEST0001&cid=1111111111.2222222222';
    const r = req(`http://127.0.0.1:4000/pwstape?pk=${encodeURIComponent(b64(real))}`, { method: 'POST', postData: `en=a&gclid=${G1}\nen=b&gclid=${G2}\n` });
    expect(decodeRequest(r)).toHaveLength(2);
    expect(clickIdsOf(r)).toEqual([{ gclid: G1 }, { gclid: G2 }]);
    expect(ga4ClickIds(r)).toEqual(clickIdsOf(r));
  });

  test('a request with no click ID gives entries with no value', () => {
    const r = req(`${GA4}&en=page_view`);
    expect(decodeRequest(r)).toHaveLength(1);
    expect(clickIdsOf(r)).toHaveLength(1);
    expect(none(clickIdsOf(r))).toBe(true);
  });

  test('a path that is not the collect endpoint gives no click ID (GA4 matches on the path, so a server container host qualifies)', () => {
    const ok = req(`${GA4}&gclid=${G1}`);
    expect(clickIdsOf(ok)).toEqual([{ gclid: G1 }]);
    const other = req(ok.url.replace('/g/collect', '/g/other'));
    expect(other.url).toContain(G1);
    expect(clickIdsOf(other)).toEqual([]);
    expect(ga4ClickIds(other)).toEqual([]);
  });

  test('a body of lines that are not form data does not throw and holds no value', () => {
    const r = req(GA4, { method: 'POST', postData: '%%%\n{"a":1}\n\u0000' });
    expect(() => clickIdsOf(r)).not.toThrow();
    expect(none(ga4ClickIds(r))).toBe(true);
    expect(none(clickIdsOf(r))).toBe(true);
  });
});

describe('google-ads', () => {
  test('a ping returns its gclid', () => {
    const r = req(`${ADS}?gclid=${G1}&label=x`, { resourceType: 'ping' });
    expect(r.url).toContain(G1);
    expect(decodeRequest(r)).toHaveLength(1);
    expect(googleAdsClickIds(r)).toEqual([{ gclid: G1 }]);
    expect(clickIdsOf(r)).toEqual([{ gclid: G1 }]);
  });

  test('a POST form body is read', () => {
    const r = req(`${ADS}?label=x`, { method: 'POST', postData: `gclid=${G2}` });
    expect(clickIdsOf(r)).toEqual([{ gclid: G2 }]);
  });

  test.each(['gbraid', 'wbraid'])('%s is not read', (name) => {
    const r = req(`${ADS}?${name}=${G1}`);
    expect(r.url).toContain(G1);
    expect(none(clickIdsOf(r))).toBe(true);
    expect(none(googleAdsClickIds(r))).toBe(true);
  });

  test('a host that is not a vendor endpoint gives no click ID', () => {
    const r = req(`https://example.test/pagead/conversion/000000001/?gclid=${G1}`);
    expect(r.url).toContain(G1);
    expect(clickIdsOf(r)).toEqual([]);
  });

  test('a URL that cannot be parsed does not throw and holds no value', () => {
    const r = req('http://[bad');
    expect(() => clickIdsOf(r)).not.toThrow();
    expect(() => googleAdsClickIds(r)).not.toThrow();
    expect(none(googleAdsClickIds(r))).toBe(true);
    expect(none(clickIdsOf(r))).toBe(true);
  });
});

describe('meta', () => {
  test('fbp and fbc from the query', () => {
    const r = req(`${META}&fbp=${FBP1}&fbc=${FBC1}`, { resourceType: 'image' });
    expect(r.url).toContain(FBP1);
    expect(metaClickIds(r)).toEqual([{ fbp: FBP1, fbc: FBC1 }]);
    expect(clickIdsOf(r)).toEqual(metaClickIds(r));
    expect(metaClickIds(r)).toHaveLength(decodeRequest(r).length);
  });

  test('fbp and fbc from a form body', () => {
    const r = req('https://www.facebook.com/tr/', { method: 'POST', postData: `id=100000000000001&ev=Purchase&fbp=${FBP2}&fbc=${FBC1}` });
    expect(clickIdsOf(r)).toEqual([{ fbp: FBP2, fbc: FBC1 }]);
  });

  test('fbp and fbc from a multipart body', () => {
    const boundary = '----fbBoundary123';
    const field = (name: string, value: string) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const postData = field('id', '100000000000001') + field('fbp', FBP1) + field('fbc', FBC1) + `--${boundary}--\r\n`;
    const r = req('https://www.facebook.com/tr/', { method: 'POST', headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` }, postData });
    expect(postData).toContain(FBP1);
    expect(metaClickIds(r)).toEqual([{ fbp: FBP1, fbc: FBC1 }]);
    expect(clickIdsOf(r)).toEqual(metaClickIds(r));
  });

  test('fbclid is not read as fbc', () => {
    const r = req(`${META}&fbclid=${FBC1}`);
    expect(r.url).toContain(FBC1);
    expect(none(clickIdsOf(r))).toBe(true);
    expect(none(metaClickIds(r))).toBe(true);
  });

  test('a host that is not a vendor endpoint gives no click ID', () => {
    const r = req(`${META}&fbp=${FBP1}`.replace('www.facebook.com', 'example.test'));
    expect(r.url).toContain(FBP1);
    expect(clickIdsOf(r)).toEqual([]);
  });

  test('a multipart content type whose boundary does not match the body does not throw', () => {
    const r = req('https://www.facebook.com/tr/', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=NOPE' }, postData: '--OTHER\r\nnot a part' });
    expect(() => clickIdsOf(r)).not.toThrow();
    expect(() => metaClickIds(r)).not.toThrow();
    expect(none(metaClickIds(r))).toBe(true);
    expect(none(clickIdsOf(r))).toBe(true);
  });
});

describe('meta-capi', () => {
  const body = (data: unknown[]) => JSON.stringify({ data });

  test('a JSON body with two items returns user_data.fbp and fbc per item', () => {
    const postData = body([{ event_name: 'A', user_data: { fbp: FBP1, fbc: FBC1 } }, { event_name: 'B', user_data: { fbp: FBP2 } }]);
    const r = req(CAPI, { method: 'POST', postData, headers: { 'content-type': 'application/json' } });
    expect(postData).toContain(FBP2);
    expect(decodeRequest(r)).toHaveLength(2);
    expect(metaCapiClickIds(r)).toEqual([{ fbp: FBP1, fbc: FBC1 }, { fbp: FBP2, fbc: undefined }]);
    expect(clickIdsOf(r)).toEqual(metaCapiClickIds(r));
  });

  test('a form body with a JSON data field is read', () => {
    const postData = new URLSearchParams({ data: JSON.stringify([{ user_data: { fbp: FBP1 } }]) }).toString();
    const r = req(CAPI, { method: 'POST', postData });
    expect(clickIdsOf(r)).toEqual([{ fbp: FBP1, fbc: undefined }]);
  });

  test('a top-level fbp outside user_data is not read', () => {
    const r = req(CAPI, { method: 'POST', postData: body([{ fbp: FBP1, user_data: {} }]) });
    expect(r.postData).toContain(FBP1);
    expect(none(clickIdsOf(r))).toBe(true);
  });

  test('a host that is not a vendor endpoint gives no click ID', () => {
    const r = req(CAPI.replace('graph.facebook.com', 'example.test'), { method: 'POST', postData: body([{ user_data: { fbp: FBP1 } }]) });
    expect(r.postData).toContain(FBP1);
    expect(clickIdsOf(r)).toEqual([]);
  });

  test('a body that is not JSON does not throw and holds no value', () => {
    for (const postData of ['{not json', new URLSearchParams({ data: 'not json' }).toString()]) {
      const r = req(CAPI, { method: 'POST', postData });
      expect(() => clickIdsOf(r)).not.toThrow();
      expect(() => metaCapiClickIds(r)).not.toThrow();
      expect(none(metaCapiClickIds(r))).toBe(true);
      expect(none(clickIdsOf(r))).toBe(true);
      expect(metaCapiClickIds(r)).toHaveLength(decodeRequest(r).length);
    }
  });
});

describe('a gateway request', () => {
  const body = { event_name: 'PageView', 'fb.pixel_id': '100000000000001', 'fb.fbp': FBP1, 'fb.clickID': FBC1 };
  const r = req('https://gw.example.com/events', { method: 'POST', headers: { 'content-type': 'text/plain' }, postData: JSON.stringify(body) });

  test('gives its fb.fbp and fb.clickID as Meta click IDs', () => {
    expect(clickIdsOf(r)).toEqual([{ fbp: FBP1, fbc: FBC1 }]);
    expect(clickIdsOf(r)).toHaveLength(decodeRequest(r).length);
  });
});

describe('meta-sgtm', () => {
  const payload = { event_name: 'PageView', event_id: 'evt-12345678', meta_data: { pixel_id: '100000000000001', _fbp: FBP1, _fbc: FBC1 } };
  const url = `https://shop.example/s?a=${encodeURIComponent(b64(JSON.stringify(payload)))}`;

  test('gives the fbp and fbc of the payload and lines up with decode', () => {
    const r = req(url);
    expect(clickIdsOf(r)).toEqual([{ fbp: FBP1, fbc: FBC1 }]);
    expect(decodeRequest(r, undefined, []).map((h) => h.vendor)).toEqual(['meta-sgtm']);
  });

  test('an empty fbp gives no fbp', () => {
    const empty = { ...payload, meta_data: { ...payload.meta_data, _fbp: '' } };
    expect(empty.meta_data._fbp).toBe('');
    expect(clickIdsOf(req(`https://shop.example/s?a=${encodeURIComponent(b64(JSON.stringify(empty)))}`))).toEqual([{ fbp: undefined, fbc: FBC1 }]);
  });
});
