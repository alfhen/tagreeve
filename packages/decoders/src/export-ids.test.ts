import { newId, type Request } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { decodeRequest, EXPORT_IDS, exportIdsOf } from './index.ts';

// I160-3: each table row gives each hit exactly its own values, and a true `ids` flag for a table name always has a value.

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

const b64 = (s: string) => Buffer.from(s).toString('base64');
const exported = (r: Request) => exportIdsOf(r, decodeRequest(r));
const loader = (real: string, over: Partial<Request> = {}) => req(`http://127.0.0.1:4000/pwpath/pwloader?k=${encodeURIComponent(b64(real))}`, { method: 'POST', postData: '', ...over });

const GA4 = 'https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001';
const ADS = 'https://www.googleadservices.com/pagead/conversion/000000001/';
const CAPI = 'https://graph.facebook.com/v21.0/100000000000001/events?access_token=pw-fixture-access-token';
const PIN_CAPI = 'https://api.pinterest.com/v5/ad_accounts/000000001/events';

describe('GA4', () => {
  test('a batch gives each line its own client ID, user ID, gclid and event ID', () => {
    const r = req(GA4, {
      method: 'POST',
      postData: 'cid=1111111111.1700000001&uid=user-a&gclid=TEST-GCLID-A&en=page_view&ep.event_id=eid-a\ncid=2222222222.1700000002&en=scroll\nen=click',
    });
    expect(exported(r)).toEqual([
      { client_id: '1111111111.1700000001', user_id: 'user-a', gclid: 'TEST-GCLID-A', event_id: 'eid-a' },
      { client_id: '2222222222.1700000002' },
      {},
    ]);
  });

  test('behind the Stape loader it reads the real request, with the loader prefix', () => {
    const r = loader('/g/collect?v=2&tid=G-PWTEST0001&cid=1111111111.2222222222&en=page_view&ep.event_id=pw-eid-prefix-1');
    expect(decodeRequest(r)[0]!.vendor).toBe('ga4');
    expect(exported(r)).toEqual([{ client_id: '1111111111.2222222222', event_id: 'pw-eid-prefix-1' }]);
  });
});

describe('Data Client', () => {
  test('direct, from the query', () => {
    const r = req('http://127.0.0.1:4000/data?v=2&tid=G-PWTEST0001&cid=1111111111.2222222222&uid=user-a&event=purchase');
    expect(exported(r)).toEqual([{ client_id: '1111111111.2222222222', user_id: 'user-a' }]);
  });

  test('direct, from a JSON body with a numeric ID', () => {
    const r = req('http://127.0.0.1:4000/data?v=2&event=purchase', { method: 'POST', postData: JSON.stringify({ event_name: 'purchase', page_location: 'http://localhost:3000/', client_id: 42, user_id: 'user-b' }) });
    expect(exported(r)).toEqual([{ client_id: '42', user_id: 'user-b' }]);
  });

  test('I170-1: behind the loader it gives the client ID and the event ID from the query', () => {
    const r = loader('/data?v=2&tid=G-PWTEST0001&cid=1111111111.2222222222&event=purchase&event_id=pw-eid-prefix-2&standin=data');
    expect(decodeRequest(r)[0]!.vendor).toBe('sgtm');
    expect(exported(r)).toEqual([{ client_id: '1111111111.2222222222', event_id: 'pw-eid-prefix-2' }]);
  });

  test('I170-1: a Data Tag POST with an event ID and no client ID gives an entry with the event ID only, direct or behind the loader', () => {
    const postData = JSON.stringify({ event_name: 'purchase', page_location: 'http://localhost:3000/', event_id: 'pw-eid-datatag-1' });
    expect(exported(req('http://127.0.0.1:4000/data?v=2&event=purchase', { method: 'POST', postData }))).toEqual([{ event_id: 'pw-eid-datatag-1' }]);
    expect(exported(loader('/data?v=2&event=purchase', { postData }))).toEqual([{ event_id: 'pw-eid-datatag-1' }]);
  });

  test('I170-1: the event ID is read as the client ID is: query first, then the body, then dtdc, and a number is kept', () => {
    const dtdc = encodeURIComponent(Buffer.from(JSON.stringify({ event_name: 'purchase', event_id: 'dt-eid' })).toString('base64'));
    expect(exported(req(`http://127.0.0.1:4000/data?v=2&dtdc=${dtdc}`))).toEqual([{ event_id: 'dt-eid' }]);
    const body = JSON.stringify({ event_name: 'purchase', page_location: 'http://localhost:3000/', event_id: 77 });
    expect(exported(req(`http://127.0.0.1:4000/data?v=2&event=purchase&dtdc=${dtdc}`, { method: 'POST', postData: body }))).toEqual([{ event_id: '77' }]);
    expect(exported(req(`http://127.0.0.1:4000/data?v=2&event=purchase&event_id=q-eid&dtdc=${dtdc}`, { method: 'POST', postData: body }))).toEqual([{ event_id: 'q-eid' }]);
  });

  test('I170-1: the decoder hit does not gain the event ID', () => {
    const r = req('http://127.0.0.1:4000/data?v=2&cid=1.2&event=purchase&event_id=pw-eid-x');
    const hit = decodeRequest(r)[0]!;
    expect(hit.ids).toEqual({ client_id: true });
    expect(JSON.stringify(hit.params)).not.toContain('pw-eid-x');
  });
});

describe('Google Ads', () => {
  test('a ping with all four IDs and an event ID gives all five', () => {
    const r = req(`${ADS}?gclid=TEST-GCLID-1&gbraid=TEST-GBRAID-1&wbraid=TEST-WBRAID-1&userId=user-c&ep.event_id=eid-ads`, { resourceType: 'ping' });
    expect(exported(r)).toEqual([{ gclid: 'TEST-GCLID-1', gbraid: 'TEST-GBRAID-1', wbraid: 'TEST-WBRAID-1', user_id: 'user-c', event_id: 'eid-ads' }]);
  });

  test('the user ID is read from uid when userId is absent', () => {
    expect(exported(req(`${ADS}?uid=user-d`))).toEqual([{ user_id: 'user-d' }]);
  });
});

describe('Meta', () => {
  test('the pixel gives fbp, fbc and its event ID, not its hashed user data', () => {
    const r = req('https://www.facebook.com/tr/?id=100000000000001&ev=Purchase&eid=evt-1&fbp=fb.1.1700000000.TEST-FBP-1&fbc=fb.1.1700000000.TEST-FBC-1&ud[em]=' + 'a'.repeat(64));
    expect(exported(r)).toEqual([{ fbp: 'fb.1.1700000000.TEST-FBP-1', fbc: 'fb.1.1700000000.TEST-FBC-1', event_id: 'evt-1' }]);
  });

  test('a Conversions API request with two items gives each its own values', () => {
    const r = req(CAPI, {
      method: 'POST',
      postData: JSON.stringify({
        data: [
          { event_name: 'PageView', event_id: 'evt-a', user_data: { fbp: 'fb.1.1.A', fbc: 'fb.1.1.CA' } },
          { event_name: 'Purchase', event_id: 'evt-b', user_data: { fbp: 'fb.1.1.B' } },
        ],
      }),
    });
    expect(exported(r)).toEqual([
      { fbp: 'fb.1.1.A', fbc: 'fb.1.1.CA', event_id: 'evt-a' },
      { fbp: 'fb.1.1.B', event_id: 'evt-b' },
    ]);
  });

  test('the gateway gives fbp, fbc and event ID', () => {
    const r = req('http://localhost:3000/events', {
      method: 'POST',
      postData: JSON.stringify({ event_name: 'PageView', event_id: 'evt-12345678', 'fb.pixel_id': '100000000000001', 'fb.fbp': 'fb.1.1700000000.TEST-FBP-AAAA', 'fb.clickID': 'fb.1.1700000000.TEST-FBC-AAAA' }),
    });
    expect(exported(r)).toEqual([{ fbp: 'fb.1.1700000000.TEST-FBP-AAAA', fbc: 'fb.1.1700000000.TEST-FBC-AAAA', event_id: 'evt-12345678' }]);
  });
});

describe('Pinterest', () => {
  test('the Conversions API gives each item its event ID only', () => {
    const r = req(PIN_CAPI, {
      method: 'POST',
      postData: JSON.stringify({ data: [{ event_name: 'checkout', event_id: 'pin-a', user_data: { em: ['x'.repeat(64)] } }, { event_name: 'page_visit', event_id: 'pin-b' }] }),
    });
    expect(exported(r)).toEqual([{ event_id: 'pin-a' }, { event_id: 'pin-b' }]);
  });
});

describe('canonical event ID fields', () => {
  test('a Meta custom or user data field named eid is not the event ID, and the eid field is', () => {
    const base = 'https://www.facebook.com/tr/?id=100000000000001&ev=Purchase';
    expect(exported(req(`${base}&cd[eid]=custom-x&ud[eid]=user-x`))).toEqual([{}]);
    expect(exported(req(`${base}&eid=real-1&cd[eid]=custom-x`))).toEqual([{ event_id: 'real-1' }]);
  });

  test('Google epn.event_id is not the event ID, for GA4 and for Ads', () => {
    expect(exported(req(`${GA4}&cid=1.2&en=a&epn.event_id=5`))).toEqual([{ client_id: '1.2' }]);
    expect(exported(req(`${ADS}?gclid=G&epn.event_id=5`))).toEqual([{ gclid: 'G' }]);
  });

  test('a Pinterest custom eventId is not the event ID, and ed.event_id and ed[event_id] are', () => {
    const at = (query: string) => req(`https://ct.pinterest.com/user/?tid=2612345678901&event=checkout&${query}`);
    expect(exported(at(`ed=${encodeURIComponent(JSON.stringify({ eventId: 'custom-x' }))}`))).toEqual([{}]);
    expect(exported(at(`ed=${encodeURIComponent(JSON.stringify({ event_id: 'pin-json' }))}`))).toEqual([{ event_id: 'pin-json' }]);
    expect(exported(at('ed[event_id]=pin-bracket'))).toEqual([{ event_id: 'pin-bracket' }]);
  });
});

describe('behind the Stape loader', () => {
  test('a gateway hit and a Meta sGTM hit keep their click IDs and event IDs', () => {
    const gateway = loader('/events', { postData: JSON.stringify({ event_name: 'PageView', event_id: 'evt-gw', 'fb.pixel_id': '100000000000001', 'fb.fbp': 'fb.1.1.GW', 'fb.clickID': 'fb.1.1.GWC' }) });
    expect(decodeRequest(gateway).map((h) => h.vendor)).toEqual(['meta-gateway']);
    expect(exported(gateway)).toEqual([{ fbp: 'fb.1.1.GW', fbc: 'fb.1.1.GWC', event_id: 'evt-gw' }]);
    const payload = Buffer.from(JSON.stringify({ event_name: 'Purchase', event_id: 'evt-sg', meta_data: { pixel_id: '100000000000001', _fbp: 'fb.1.1.SG' } })).toString('base64');
    const sgtm = loader(`/s?a=${encodeURIComponent(payload)}`);
    expect(decodeRequest(sgtm).map((h) => h.vendor)).toEqual(['meta-sgtm']);
    expect(exported(sgtm)).toEqual([{ fbp: 'fb.1.1.SG', event_id: 'evt-sg' }]);
  });
});

describe('Data Client payload', () => {
  const dtdc = (o: object) => encodeURIComponent(Buffer.from(JSON.stringify(o)).toString('base64'));
  test('client_id and user_id in the decoded dtdc payload are exported, and the query wins over it', () => {
    expect(exported(req(`http://127.0.0.1:4000/data?v=2&dtdc=${dtdc({ event_name: 'purchase', client_id: 'dt.1', user_id: 'dt-user' })}`))).toEqual([{ client_id: 'dt.1', user_id: 'dt-user' }]);
    expect(exported(req(`http://127.0.0.1:4000/data?v=2&cid=q.1&dtdc=${dtdc({ event_name: 'purchase', client_id: 'dt.1' })}`))).toEqual([{ client_id: 'q.1' }]);
  });
});

test('a custom tracker whose vendor name is an inherited object property gives nothing and does not throw', () => {
  const entry = { vendor: 'constructor', host: 'tracker.example', source: 'https://tracker.example/docs' };
  const r = req('https://tracker.example/collect?ev=a&x=1');
  const hits = decodeRequest(r, undefined, [entry]);
  expect(hits.map((h) => h.vendor)).toEqual(['constructor']);
  expect(exportIdsOf(r, hits)).toEqual([{}]);
});

describe('Meta sGTM and Pinterest pixel rows', () => {
  test('the Meta sGTM hit gives fbp, fbc and event ID and its true flags have values', () => {
    const payload = Buffer.from(JSON.stringify({ event_name: 'Purchase', event_id: 'evt-sg', meta_data: { pixel_id: '100000000000001', _fbp: 'fb.1.1.SG', _fbc: 'fb.1.1.SGC' } })).toString('base64');
    const r = req(`https://shop.example/s?a=${encodeURIComponent(payload)}`);
    const [hit] = decodeRequest(r);
    expect(hit!.ids).toMatchObject({ event_id: true, fbp: true, fbc: true });
    expect(exported(r)).toEqual([{ fbp: 'fb.1.1.SG', fbc: 'fb.1.1.SGC', event_id: 'evt-sg' }]);
  });

  test('the Pinterest pixel hit gives its event ID only', () => {
    const r = req(`https://ct.pinterest.com/user/?tid=2612345678901&event=checkout&ed=${encodeURIComponent(JSON.stringify({ event_id: 'pin-1', order_id: 'o-1' }))}`);
    expect(decodeRequest(r).map((h) => h.vendor)).toEqual(['pinterest']);
    expect(exported(r)).toEqual([{ event_id: 'pin-1' }]);
  });
});

test('a hit of a vendor with no table row, and a request no decoder reads, give nothing', () => {
  const unknown = req('https://example.test/plain');
  expect(exportIdsOf(unknown, decodeRequest(unknown))).toEqual([]);
});

test('every ID flag a decoder sets for a table name has a value in the export', () => {
  const requests = [
    req(GA4, { method: 'POST', postData: 'cid=1.2&uid=u&en=a\ncid=3.4&en=b' }),
    loader('/g/collect?v=2&tid=G-PWTEST0001&cid=1.2&en=page_view'),
    req('http://127.0.0.1:4000/data?v=2&cid=1.2&uid=u&event=purchase'),
    req('http://127.0.0.1:4000/data?v=2&event=purchase', { method: 'POST', postData: JSON.stringify({ event_name: 'p', page_location: 'http://localhost:3000/', client_id: 7 }) }),
    req(`${ADS}?gclid=G&gbraid=B&wbraid=W&uid=u`),
    req('https://www.facebook.com/tr/?id=100000000000001&ev=PageView&fbp=P&fbc=C'),
    req(CAPI, { method: 'POST', postData: JSON.stringify({ data: [{ event_name: 'a', event_id: 'e1', user_data: { fbp: 'P' } }, { event_name: 'b', event_id: 'e2', user_data: { fbc: 'C' } }] }) }),
    req(PIN_CAPI, { method: 'POST', postData: JSON.stringify({ data: [{ event_name: 'a', event_id: 'e1' }] }) }),
  ];
  let flagged = 0;
  for (const r of requests) {
    const hits = decodeRequest(r);
    const values = exportIdsOf(r, hits);
    expect(values).toHaveLength(hits.length);
    hits.forEach((hit, i) => {
      for (const name of EXPORT_IDS[hit.vendor] ?? []) {
        if (hit.ids[name] === true) {
          flagged++;
          expect(values[i]![name], `${hit.vendor} ${name}`).toBeTruthy();
        }
      }
    });
  }
  expect(flagged).toBeGreaterThan(10);
});

test('the table is exactly the documented list', () => {
  expect(EXPORT_IDS).toEqual({
    ga4: ['client_id', 'user_id', 'gclid', 'event_id'],
    sgtm: ['client_id', 'user_id', 'event_id'],
    'google-ads': ['gclid', 'gbraid', 'wbraid', 'user_id', 'event_id'],
    meta: ['fbp', 'fbc', 'event_id'],
    'meta-capi': ['fbp', 'fbc', 'event_id'],
    'meta-gateway': ['fbp', 'fbc', 'event_id'],
    'meta-sgtm': ['fbp', 'fbc', 'event_id'],
    pinterest: ['event_id'],
    'pinterest-capi': ['event_id'],
  });
});
