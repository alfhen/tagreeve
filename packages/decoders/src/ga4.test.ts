import { newId, type Request } from '@tagreeve/core';
import { expect, test } from 'vitest';
import { decodeRequest, decoders, ga4HitConsentUpdates, ga4HitIds, gcdLetters, gcdSignals, isCollectionEndpoint, isSandboxPageUrl, sameGcdState } from './index.ts';

const PAGE = 'http://localhost:3000/products/fake-tee';
const SANDBOX = 'http://localhost:3000/web-pixels@0.0.0-fixture/sandbox/modern/';
const BASE = 'v=2&tid=G-PWTEST0001&cid=1111111111.2222222222';

function req(url: string, over: Partial<Request> = {}): Request {
  return {
    type: 'request',
    id: newId('request'),
    runId: newId('run'),
    stepId: null,
    t: 1_800_000_000_000,
    method: 'GET',
    url,
    resourceType: 'image',
    frameUrl: PAGE,
    initiator: null,
    headers: {},
    postData: null,
    outcome: 'stubbed',
    ...over,
  };
}

const collect = (query: string, over: Partial<Request> = {}) =>
  req(`https://region1.google-analytics.com/g/collect?${query}`, over);

test('decodes a GET page_view', () => {
  const r = collect(`${BASE}&en=page_view&dl=${encodeURIComponent(PAGE)}`);
  const [hit, ...rest] = decodeRequest(r);
  expect(rest).toEqual([]);
  expect(hit).toMatchObject({
    type: 'hit',
    vendor: 'ga4',
    event: 'page_view',
    page: PAGE,
    transport: 'image',
    requestId: r.id,
    runId: r.runId,
    t: r.t,
    ids: { client_id: true },
    params: { tid: 'G-PWTEST0001' },
  });
  expect(hit?.ids).not.toHaveProperty('user_id');
});

test('decodes a three-event batch with shared URL params and per-line overrides', () => {
  const r = collect(`${BASE}&dl=${encodeURIComponent(PAGE)}&gcs=G111`, {
    method: 'POST',
    resourceType: 'fetch',
    postData: ['en=page_view', 'en=add_to_cart&ep.item=tee&epn.value=19.5', 'en=scroll&dl=https%3A%2F%2Fexample.com%2Fx&gcs=G100', ''].join('\n'),
  });
  const hits = decodeRequest(r);
  expect(hits.map((h) => h.event)).toEqual(['page_view', 'add_to_cart', 'scroll']);
  expect(new Set(hits.map((h) => h.id)).size).toBe(3);
  expect(hits.map((h) => h.page)).toEqual([PAGE, PAGE, 'https://example.com/x']);
  expect(hits[1]?.params).toEqual({ tid: 'G-PWTEST0001', item: 'tee', value: '19.5' });
  expect(hits.map((h) => h.consent.analytics)).toEqual(['granted', 'granted', 'denied']);
  expect(hits.every((h) => h.transport === 'fetch' && h.ids.client_id)).toBe(true);
});

test('uses the passed id factory', () => {
  const ids = ['hit_A', 'hit_B'] as const;
  let i = 0;
  const hits = decodeRequest(collect(`${BASE}`, { postData: 'en=a\nen=b' }), () => ids[i++] as `hit_${string}`);
  expect(hits.map((h) => h.id)).toEqual(['hit_A', 'hit_B']);
});

test('G100 is denied for ads and analytics', () => {
  const [hit] = decodeRequest(collect(`${BASE}&en=page_view&gcs=G100`));
  expect(hit?.consent).toMatchObject({
    ads: 'denied',
    analytics: 'denied',
    adUserData: 'unknown',
    adPersonalization: 'unknown',
    raw: { gcs: 'G100' },
  });
});

test('G111 is granted for ads and analytics', () => {
  const [hit] = decodeRequest(collect(`${BASE}&en=page_view&gcs=G111`));
  expect(hit?.consent).toMatchObject({ ads: 'granted', analytics: 'granted', raw: { gcs: 'G111' } });
});

test('G110 splits ads and analytics', () => {
  const [hit] = decodeRequest(collect(`${BASE}&en=page_view&gcs=G110`));
  expect(hit?.consent).toMatchObject({ ads: 'granted', analytics: 'denied' });
});

test('gcd with defaults and updates', () => {
  const [accepted] = decodeRequest(collect(`${BASE}&en=purchase&gcd=13r3r3r3r5`));
  expect(accepted?.consent).toEqual({
    ads: 'granted',
    analytics: 'granted',
    adUserData: 'granted',
    adPersonalization: 'granted',
    raw: { gcd: '13r3r3r3r5' },
  });
  const [mixed] = decodeRequest(collect(`${BASE}&en=purchase&gcd=11r1q1t1p5`));
  expect(mixed?.consent).toMatchObject({
    ads: 'granted',
    analytics: 'denied',
    adUserData: 'granted',
    adPersonalization: 'denied',
  });
  const [unset] = decodeRequest(collect(`${BASE}&en=purchase&gcd=13l3l3l2l2`));
  expect(unset?.consent).toMatchObject({
    ads: 'unknown',
    analytics: 'unknown',
    adUserData: 'unknown',
    adPersonalization: 'unknown',
  });
});

test('gcd with five letters, as gtag sends it', () => {
  const [granted] = decodeRequest(collect(`${BASE}&en=purchase&gcd=13r3r3r2r5l1`));
  expect(granted?.consent).toMatchObject({
    ads: 'granted',
    analytics: 'granted',
    adUserData: 'granted',
    adPersonalization: 'granted',
  });
  const [denied] = decodeRequest(collect(`${BASE}&en=purchase&gcd=13p3p3p2p5l1`));
  expect(denied?.consent).toMatchObject({
    ads: 'denied',
    analytics: 'denied',
    adUserData: 'denied',
    adPersonalization: 'denied',
  });
});

test('gcs wins over gcd for ads and analytics', () => {
  const [hit] = decodeRequest(collect(`${BASE}&en=x&gcs=G100&gcd=13r3r3r3r5`));
  expect(hit?.consent).toMatchObject({ ads: 'denied', analytics: 'denied', adUserData: 'granted' });
});

test('missing or malformed consent is unknown', () => {
  const [none] = decodeRequest(collect(`${BASE}&en=x`));
  const [bad] = decodeRequest(collect(`${BASE}&en=x&gcs=nope&gcd=zz`));
  for (const hit of [none, bad]) {
    expect(hit?.consent).toMatchObject({
      ads: 'unknown',
      analytics: 'unknown',
      adUserData: 'unknown',
      adPersonalization: 'unknown',
    });
  }
  expect(none?.consent.raw).toEqual({});
});

test('user_id is present only when uid is set', () => {
  const [withUid] = decodeRequest(collect(`${BASE}&en=purchase&uid=fixture-user-0001&gcs=G100`));
  const [without] = decodeRequest(collect(`${BASE}&en=purchase&uid=`));
  expect(withUid?.ids.user_id).toBe(true);
  expect(without?.ids).not.toHaveProperty('user_id');
});

test('ping maps to beacon and xhr stays', () => {
  const [beacon] = decodeRequest(collect(`${BASE}&en=x`, { resourceType: 'ping', method: 'POST' }));
  const [xhr] = decodeRequest(collect(`${BASE}&en=x`, { resourceType: 'xhr' }));
  expect(beacon?.transport).toBe('beacon');
  expect(xhr?.transport).toBe('xhr');
});

test('matches any host, including first-party server containers', () => {
  for (const host of [
    'www.google-analytics.com',
    'region1.google-analytics.com',
    'analytics.google.com',
    'sgtm.example.com',
  ]) {
    const r = req(`https://${host}/g/collect?${BASE}&en=page_view`);
    expect(decodeRequest(r)).toHaveLength(1);
    expect(isCollectionEndpoint(r)).toBe(true);
  }
});

test('does not match other paths or v=1', () => {
  for (const url of [
    `https://www.googletagmanager.com/gtag/js?id=G-PWTEST0001`,
    `https://www.google-analytics.com/j/collect?v=1&tid=UA-1`,
    `https://www.google-analytics.com/g/collect?tid=G-PWTEST0001&en=x`,
    `https://example.com/other?v=2`,
    'not a url',
  ]) {
    const r = req(url);
    expect(decodeRequest(r)).toEqual([]);
    expect(isCollectionEndpoint(r)).toBe(false);
  }
});

test('page from a sandbox frame is detectable', () => {
  const [hit] = decodeRequest(collect(`${BASE}&en=page_view&dl=${encodeURIComponent(SANDBOX)}`));
  expect(isSandboxPageUrl(hit?.page)).toBe(true);
  expect(isSandboxPageUrl(PAGE)).toBe(false);
  expect(isSandboxPageUrl(null)).toBe(false);
  expect(isSandboxPageUrl('/web-pixels@abc/sandbox/x')).toBe(true);
  expect(isSandboxPageUrl('http://localhost/?next=/web-pixels@1/sandbox/')).toBe(false);
  const custom = '/custom/web-pixel-000000001@1/sandbox/modern/page-name';
  expect(isSandboxPageUrl(`https://shop.example.com/web-pixels@abc123${custom}`)).toBe(true);
  expect(isSandboxPageUrl(`https://shop.example.com/wpm@0000000000000000${custom}`)).toBe(true);
  expect(isSandboxPageUrl('https://shop.example.com/products/sandbox/x')).toBe(false);
});

test('the registry lists ga4', () => {
  expect(decoders.map((d) => d.name)).toContain('ga4');
});

test('decodes /g/collect under a site path prefix', () => {
  const r = req(`https://shop.example.com/metrics/g/collect?${BASE}&en=page_view`);
  expect(isCollectionEndpoint(r)).toBe(true);
  expect(decodeRequest(r)[0]).toMatchObject({ vendor: 'ga4', event: 'page_view' });
  expect(isCollectionEndpoint(req('https://shop.example.com/metrics/g/collect?en=page_view'))).toBe(false);
  expect(isCollectionEndpoint(req(`https://shop.example.com/g/collector?${BASE}`))).toBe(false);
});

test('gcdSignals pins each letter class', () => {
  const s = gcdSignals('13p3q3r3t5');
  expect(s?.ad_storage).toEqual({ notSet: false, default: 'denied', update: 'unknown' });
  expect(s?.analytics_storage).toEqual({ notSet: false, default: 'denied', update: 'denied' });
  expect(s?.ad_user_data).toEqual({ notSet: false, default: 'denied', update: 'granted' });
  expect(s?.ad_personalization).toEqual({ notSet: false, default: 'granted', update: 'unknown' });
  const u = gcdSignals('13m3n3u3v5');
  expect(u?.ad_storage).toEqual({ notSet: false, default: 'unknown', update: 'denied' });
  expect(u?.analytics_storage).toEqual({ notSet: false, default: 'unknown', update: 'granted' });
  expect(u?.ad_user_data).toEqual({ notSet: false, default: 'granted', update: 'denied' });
  expect(u?.ad_personalization).toEqual({ notSet: false, default: 'granted', update: 'granted' });
  expect(gcdSignals('13l3r3l3r5')).toMatchObject({ ad_storage: { notSet: true }, analytics_storage: { notSet: false }, ad_user_data: { notSet: true } });
});

test('gcdSignals is undefined for a missing or short gcd', () => {
  expect(gcdSignals(undefined)).toBeUndefined();
  expect(gcdSignals('13r3')).toBeUndefined();
});

test('gcdLetters reads the four letters, shows ? for an unknown one and is undefined when gcdSignals is', () => {
  expect(gcdLetters('13l3r3r3r5')).toEqual(['l', 'r', 'r', 'r']);
  expect(gcdLetters('13z3r3r3x5')).toEqual(['?', 'r', 'r', '?']);
  expect(gcdLetters('13r9r8l7l6l1~424242')).toEqual(['r', 'r', 'l', 'l']);
  expect(gcdLetters('13r3r3r3')).toBeUndefined();
  expect(gcdLetters(undefined)).toBeUndefined();
});

test.each([
  [0, 'ad_storage'],
  [1, 'analytics_storage'],
  [2, 'ad_user_data'],
  [3, 'ad_personalization'],
] as const)('gcdSignals and gcdLetters read the same index for signal %i', (index, signal) => {
  const letters = ['r', 'r', 'r', 'r'];
  letters[index] = 'l';
  const gcd = `13${letters.join('3')}5`;
  expect(gcdLetters(gcd)![index]).toBe('l');
  const signals = gcdSignals(gcd)!;
  for (const name of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization'] as const) {
    expect(signals[name].notSet, name).toBe(name === signal);
  }
});

test('gcdLetters shows ? for an unknown letter', () => {
  expect(gcdLetters('13p3q3r3z5')).toEqual(['p', 'q', 'r', '?']);
});

const FAKE_CID = '4821907365.1730000001';
const FAKE_SID = '1730000002';

test('ga4HitIds reads the cid and sid of a hit behind the Stape custom loader, as decode sees it', () => {
  const inner = `/g/collect?v=2&tid=G-PWTEST0001&cid=${FAKE_CID}&sid=${FAKE_SID}&en=page_view`;
  const wrapped = req(`http://127.0.0.1:4000/pwstape?pk=${encodeURIComponent(Buffer.from(inner).toString('base64'))}`, { resourceType: 'fetch' });
  expect(ga4HitIds(wrapped)).toEqual([{ cid: FAKE_CID, sid: FAKE_SID }]);
  const hits = decodeRequest(wrapped);
  expect(hits).toHaveLength(1);
  expect(hits[0]!.vendor).toBe('ga4');
});

test('ga4HitIds returns one entry per hit in decode order, with undefined for a missing id', () => {
  const body = [`en=page_view&sid=${FAKE_SID}`, 'en=scroll&cid=9990000001.1730000009&sid=1730000010', 'en=click'].join('\n');
  const r = req(`https://region1.google-analytics.com/g/collect?${BASE}`, { method: 'POST', postData: body });
  const ids = ga4HitIds(r);
  expect(ids).toEqual([
    { cid: '1111111111.2222222222', sid: FAKE_SID },
    { cid: '9990000001.1730000009', sid: '1730000010' },
    { cid: '1111111111.2222222222', sid: undefined },
  ]);
  expect(ids).toHaveLength(decodeRequest(r).map((h) => h.event).length);
  expect(decodeRequest(r).map((h) => h.event)).toEqual(['page_view', 'scroll', 'click']);
});

test('ga4HitIds returns an empty list for a request that is not GA4 or has an unparsable URL', () => {
  expect(ga4HitIds(req('https://example.com/other?cid=1'))).toEqual([]);
  expect(() => ga4HitIds(req('not a url'))).not.toThrow();
  expect(ga4HitIds(req('not a url'))).toEqual([]);
});

test('sameGcdState pairs p with q and t with v at the signal letters only', () => {
  for (const [a, b] of [['13p3p3p2p5l1', '13q3q3q2q5l1'], ['13q3q3q2q5l1', '13p3p3p2p5l1'], ['13t3t3t2t5l1', '13v3v3v2v5l1'], ['13p3t3p2p5l1', '13q3v3p2p5l1']] as const) {
    expect(sameGcdState(a, b)).toBe(true);
  }
  for (const [a, b] of [['13p3p3p2p5l1', '13r3p3p2p5l1'], ['13l3p3p2p5l1', '13p3p3p2p5l1'], ['13p3p3p2p5l1', '13t3p3p2p5l1'], ['13p3p3p2p5l1', '14q3q3q2q5l1'], ['13p3p3p2p5l1', '13p3p3p2p5p1'], ['13p3p3p', '13q3q3q']] as const) {
    expect(sameGcdState(a, b)).toBe(false);
  }
});

test('sameGcdState is false and does not throw for an empty, short or unequal-length string', () => {
  for (const [a, b] of [['', '13p3p3p2p5l1'], ['13p3p3p2p5l1', ''], ['13p3', '13q3'], ['13p3p3p2p5l1', '13q3q3q2q5l1~1']] as const) {
    expect(sameGcdState(a, b)).toBe(false);
  }
});

test('ga4ClickIds returns one gclid per line and decode output is unchanged', () => {
  const r = req('https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001&cid=1.2', { method: 'POST', postData: 'en=a&gclid=TEST-GCLID-0001\nen=b\n' });
  expect(decodeRequest(r)).toHaveLength(2);
  expect(ga4ClickIds(r)).toEqual([{ gclid: 'TEST-GCLID-0001' }, { gclid: undefined }]);
  expect(decodeRequest(r)[0]!.ids).toEqual({ client_id: true });
});
import { ga4ClickIds } from './index.ts';

test('ga4HitConsentUpdates reads gcu=1 per hit in decode order, from the URL or a line, and behind the Stape loader', () => {
  const body = [`en=page_view&cid=${FAKE_CID}`, `en=page_view&cid=${FAKE_CID}&gcu=1`, 'en=scroll'].join('\n');
  const r = req(`https://region1.google-analytics.com/g/collect?${BASE}`, { method: 'POST', postData: body });
  expect(ga4HitConsentUpdates(r)).toEqual([false, true, false]);
  expect(ga4HitConsentUpdates(req(`https://region1.google-analytics.com/g/collect?${BASE}&gcu=1`, { method: 'POST', postData: 'en=a\nen=b' }))).toEqual([true, true]);
  expect(ga4HitConsentUpdates(req(`https://region1.google-analytics.com/g/collect?${BASE}&xgcu=1`))).toEqual([false]);
  const inner = `/g/collect?v=2&tid=G-PWTEST0001&cid=${FAKE_CID}&en=page_view&gcu=1`;
  const wrapped = req(`http://127.0.0.1:4000/pwstape?pk=${encodeURIComponent(Buffer.from(inner).toString('base64'))}`, { resourceType: 'fetch' });
  expect(ga4HitConsentUpdates(wrapped)).toEqual([true]);
  expect(ga4HitConsentUpdates(req('https://example.com/other?gcu=1'))).toEqual([]);
  expect(ga4HitConsentUpdates(req('not a url'))).toEqual([]);
});
