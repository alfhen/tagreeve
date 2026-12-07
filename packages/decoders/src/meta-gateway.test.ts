import { newId, type Request } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { PAGE_FIELDS } from './page-fields.ts';
import { clickIdsOf, decoders, decodeRequest, isCollectionEndpoint } from './index.ts';

const BODY = {
  event_name: 'PageView',
  event_id: 'evt-12345678',
  'fb.pixel_id': '100000000000001',
  'fb.fbp': 'fb.1.1700000000.TEST-FBP-AAAA',
  'fb.clickID': 'fb.1.1700000000.TEST-FBC-AAAA',
  website_context: { location: 'https://shop.example.com/pw-page', referrer: 'https://shop.example.com/' },
  smart_setup: { pw_fixture: '1' },
};

function req(over: Partial<Request> = {}, body: unknown = BODY): Request {
  return {
    type: 'request',
    id: newId('request'),
    runId: newId('run'),
    stepId: null,
    t: 1_800_000_000_000,
    method: 'POST',
    url: 'https://gw.example.com/events',
    resourceType: 'fetch',
    frameUrl: 'https://shop.example.com/pw-page',
    initiator: null,
    headers: { 'content-type': 'text/plain' },
    postData: typeof body === 'string' ? body : JSON.stringify(body),
    outcome: 'stubbed',
    ...over,
  };
}

const gatewayHits = (r: Request) => decodeRequest(r).filter((h) => h.vendor === 'meta-gateway');
const gateway = decoders.find((d) => d.name === 'meta-gateway')!;

describe('a gateway request', () => {
  test('decodes to one hit with the event, params, ID presence, page and field names', () => {
    const r = req();
    const hits = decodeRequest(r);
    expect(hits).toHaveLength(1);
    const hit = hits[0]!;
    expect(hit.vendor).toBe('meta-gateway');
    expect(hit.event).toBe('PageView');
    expect(hit.params['fb.pixel_id']).toBe('100000000000001');
    expect(hit.ids.fbp).toBe(true);
    expect(hit.ids.fbc).toBe(true);
    expect(hit.ids.event_id).toBe(true);
    expect(hit.page).toBe('https://shop.example.com/pw-page');
    expect(hit.fields).toEqual(expect.arrayContaining(['fb.pixel_id', 'fb.fbp', 'fb.clickID', 'website_context.location', 'website_context.referrer']));
    expect(isCollectionEndpoint(r)).toBe(true);
    expect(isCollectionEndpoint(r, [])).toBe(true);
  });

  test('is claimed by the gateway decoder only', () => {
    expect(decoders.filter((d) => d.match(req())).map((d) => d.name)).toEqual(['meta-gateway']);
  });

  test('keeps no click ID or event ID value in the ids', () => {
    const { ids } = gatewayHits(req())[0]!;
    expect(Object.values(ids).every((v) => v === true)).toBe(true);
  });

  test('without the click IDs and the event ID gives no such ids', () => {
    const { event_id, 'fb.fbp': fbp, 'fb.clickID': clickId, ...rest } = BODY;
    expect([event_id, fbp, clickId]).toHaveLength(3);
    const hit = gatewayHits(req({}, rest))[0]!;
    expect(hit.ids).not.toHaveProperty('fbp');
    expect(hit.ids).not.toHaveProperty('fbc');
    expect(hit.ids).not.toHaveProperty('event_id');
  });

  test('on localhost, or with application/json, is still one hit', () => {
    expect(gatewayHits(req({ url: 'http://localhost:3000/events' }))).toHaveLength(1);
    expect(gatewayHits(req({ headers: { 'content-type': 'application/json' } }))).toHaveLength(1);
  });

  test('a nested fb.pixel_id is not the pixel', () => {
    const body = { event_name: 'PageView', fb: { pixel_id: '100000000000001' } };
    expect(Object.hasOwn(body, 'fb.pixel_id')).toBe(false);
    expect(body.fb.pixel_id).toBe('100000000000001');
    expect(gatewayHits(req({}, body))).toHaveLength(0);
  });

  test('its page fields name the website context', () => {
    expect(PAGE_FIELDS['meta-gateway']).toEqual({ page: ['website_context.location'], referrer: ['website_context.referrer'] });
  });

  test('metaGateway click IDs are the fbp and clickID', () => {
    expect(clickIdsOf(req())).toEqual([{ fbp: BODY['fb.fbp'], fbc: BODY['fb.clickID'] }]);
  });
});

describe('a request that is not a gateway request', () => {
  const cut = '{"event_name":"PageView","fb.pixel_id":"100000000000001"';
  const bodyOf = (r: Request) => JSON.parse(r.postData!) as Record<string, unknown>;
  const cases: [string, Request, (r: Request) => void][] = [
    ['no fb.pixel_id', req({}, { ...BODY, 'fb.pixel_id': undefined }), () => undefined],
    ['a non-digit pixel', req({}, { ...BODY, 'fb.pixel_id': 'abc' }), () => undefined],
    ['a 5-digit pixel', req({}, { ...BODY, 'fb.pixel_id': '10000' }), () => undefined],
    ['a 21-digit pixel', req({}, { ...BODY, 'fb.pixel_id': '1'.repeat(21) }), (r) => expect(String(bodyOf(r)['fb.pixel_id'])).toHaveLength(21)],
    ['a numeric pixel', req({}, { ...BODY, 'fb.pixel_id': 100000000000001 }), () => undefined],
    ['no event_name', req({}, { ...BODY, event_name: undefined }), (r) => expect('event_name' in bodyOf(r)).toBe(false)],
    ['a numeric event_name', req({}, { ...BODY, event_name: 7 }), (r) => expect(bodyOf(r).event_name).toBe(7)],
    ['another path', req({ url: 'https://gw.example.com/api/events' }), (r) => expect(new URL(r.url).pathname).toBe('/api/events')],
    ['a GET', req({ method: 'GET' }), () => undefined],
    ['a cut body', req({}, cut), () => expect(() => JSON.parse(cut)).toThrow()],
    ['an array body', req({}, [BODY]), () => expect(Array.isArray(JSON.parse(JSON.stringify([BODY])))).toBe(true)],
  ];

  test.each(cases)('%s gives no hit and is no collection endpoint', (_, r, holds) => {
    holds(r);
    expect(decodeRequest(r).some((h) => h.vendor === 'meta-gateway')).toBe(false);
    expect(gateway.match(r)).toBe(false);
    expect(gateway.isCollectionEndpoint(r)).toBe(false);
    expect(isCollectionEndpoint(r, [])).toBe(false);
  });

  test('the cases hold what they say', () => {
    const [, noPixel] = cases[0]!;
    expect((JSON.parse(noPixel.postData!) as Record<string, unknown>)['fb.pixel_id']).toBeUndefined();
    expect((JSON.parse(cases[1]![1].postData!) as Record<string, unknown>)['fb.pixel_id']).toBe('abc');
    expect(cases[2]![1].postData).toContain('"fb.pixel_id":"10000"');
    expect(cases[4]![1].postData).toContain('"fb.pixel_id":100000000000001');
    expect(cases[8]![1].method).toBe('GET');
  });

  test.each([['6 digits', '100000'], ['20 digits', '10000000000000000001']])('a pixel of %s is a hit', (_, pixel) => {
    expect(gatewayHits(req({}, { ...BODY, 'fb.pixel_id': pixel }))).toHaveLength(1);
  });
});
