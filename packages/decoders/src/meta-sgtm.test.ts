import { newId, type Request } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { clickIdsOf, decodeRequest, isCollectionEndpoint, PAGE_FIELDS, STAPE_LOADER_TRANSPORT, type TrackerEntry } from './index.ts';

const PAYLOAD = {
  event_name: 'InitiateCheckout',
  event_id: 'evt-12345678',
  event_time: 1_800_000_000,
  page_location: 'https://shop.example/pw-page',
  page_referrer: 'https://shop.example/',
  user_agent: 'Mozilla/5.0 (fixture) >>>???',
  meta_data: {
    pixel_id: '100000000000001',
    _fbp: 'fb.1.1700000000.TEST-FBP-AAAA',
    _fbc: 'fb.1.1700000000.TEST-FBC-AAAA',
    ad_storage: true,
    ad_user_data: true,
  },
};

const enc = (value: unknown, form: 'std' | 'url' | 'bare' = 'std'): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const std = Buffer.from(text).toString('base64');
  if (form === 'std') return std;
  const urlSafe = std.replace(/\+/g, '-').replace(/\//g, '_');
  return form === 'url' ? urlSafe : urlSafe.replace(/=+$/, '');
};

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
    frameUrl: 'https://shop.example/pw-page',
    initiator: null,
    headers: {},
    postData: null,
    outcome: 'stubbed',
    ...over,
  };
}

const at = (path: string, a: string) => `https://shop.example${path}?a=${encodeURIComponent(a)}`;
const hitsOf = (r: Request) => decodeRequest(r, undefined, []);
const sgtmHits = (r: Request) => hitsOf(r).filter((h) => h.vendor === 'meta-sgtm');
const withMeta = (change: Record<string, unknown>) => ({ ...PAYLOAD, meta_data: { ...PAYLOAD.meta_data, ...change } });
const without = (o: Record<string, unknown>, key: string): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

describe('a Meta web tag request to the server container', () => {
  test.each(['/s', '/a/b/s'])('%s decodes to one hit and no tracker hit', (path) => {
    const r = req(at(path, enc(PAYLOAD)));
    const hits = hitsOf(r);
    expect(hits).toHaveLength(1);
    const hit = hits[0]!;
    expect(hit.vendor).toBe('meta-sgtm');
    expect(hit.event).toBe('InitiateCheckout');
    expect(hit.params).toEqual({ pixel_id: '100000000000001', event_id: 'evt-12345678' });
    expect(hit.ids).toEqual({ event_id: true, fbp: true, fbc: true });
    expect(hit.page).toBe('https://shop.example/pw-page');
    expect(hit.consent).toEqual({ ads: 'unknown', analytics: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} });
    expect(hit.fields).toEqual(
      ['event_id', 'event_name', 'event_time', 'meta_data._fbc', 'meta_data._fbp', 'meta_data.ad_storage', 'meta_data.ad_user_data', 'meta_data.pixel_id', 'page_location', 'page_referrer', 'user_agent'].sort(),
    );
    expect(isCollectionEndpoint(r)).toBe(true);
  });

  test.each(['_fbp', '_fbc'])('without %s, or with it empty, the hit has no such id', (name) => {
    const key = name.slice(1);
    for (const payload of [withMeta({ [name]: undefined }), withMeta({ [name]: '' })]) {
      const held = (payload.meta_data as Record<string, unknown>)[name];
      expect(held === undefined || held === '').toBe(true);
      const hits = sgtmHits(req(at('/s', enc(payload))));
      expect(hits).toHaveLength(1);
      expect(hits[0]!.ids[key]).toBeUndefined();
      expect(hits[0]!.ids.event_id).toBe(true);
    }
  });

  test('standard, url-safe and unpadded base64 give the same hit', () => {
    const forms = (['std', 'url', 'bare'] as const).map((f) => enc(PAYLOAD, f));
    expect(new Set(forms).size).toBe(3);
    const hits = forms.map((a) => sgtmHits(req(at('/s', a)))[0]!);
    for (const h of hits) expect({ ...h, id: '', requestId: '', runId: '' }).toEqual({ ...hits[0]!, id: '', requestId: '', runId: '' });
    expect(hits[0]!.event).toBe('InitiateCheckout');
  });

  test('a POST matches too, and a custom loader URL gives the hit with the loader transport', () => {
    expect(sgtmHits(req(at('/s', enc(PAYLOAD)), { method: 'POST', postData: 'x' }))).toHaveLength(1);
    const loader = req(`https://sgtm.example.invalid/pwloader?k=${encodeURIComponent(enc(`/s?a=${encodeURIComponent(enc(PAYLOAD))}`))}`);
    const hits = hitsOf(loader);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.vendor).toBe('meta-sgtm');
    expect(hits[0]!.transport.endsWith(STAPE_LOADER_TRANSPORT)).toBe(true);
  });

  describe('the body of a POST', () => {
    const url = at('/s', enc(PAYLOAD));
    const post = (postData: string | null) => sgtmHits(req(url, { method: 'POST', postData }))[0]!;
    const plain = sgtmHits(req(url))[0]!;

    test('a JSON body adds its field names and no value', () => {
      const hit = post('{"user_data":{"em":"pw-body-value"},"extra":1}');
      expect(hit.fields).toEqual([...plain.fields!, 'extra', 'user_data.em'].sort());
      expect(hit.fieldsComplete).toBe(true);
      expect(JSON.stringify([hit.fields, hit.params])).not.toContain('pw-body-value');
    });

    test('a form body adds its field names', () => {
      const hit = post('extra=1&em=pw-body-value');
      expect(hit.fields).toEqual([...plain.fields!, 'em', 'extra'].sort());
      expect(hit.fieldsComplete).toBe(true);
    });

    test('a JSON body that does not parse makes the fields incomplete', () => {
      const hit = post('{"extra":');
      expect(hit.fields).toEqual(plain.fields);
      expect(hit.fieldsComplete).toBe(false);
    });

    test.each([null, '', '  '])('an empty body %j and a GET give the hit of a GET', (body) => {
      expect(post(body)).toEqual({ ...plain, id: expect.any(String), requestId: expect.any(String), runId: expect.any(String) });
      expect(plain.fieldsComplete).toBe(true);
    });
  });

  test('a payload nested too deep to read keeps the hit and makes the fields incomplete', () => {
    const deep = `${'['.repeat(50_000)}${']'.repeat(50_000)}`;
    const hits = sgtmHits(req(at('/s', enc(`${JSON.stringify(PAYLOAD).slice(0, -1)},"deep":${deep}}`))));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.fieldsComplete).toBe(false);
  });

  test('a parameter uid beside a is in fields and idFields', () => {
    const r = req(`${at('/s', enc(PAYLOAD))}&uid=pw-user-0001`);
    const hit = sgtmHits(r)[0]!;
    expect(hit.fields).toContain('uid');
    expect(hit.idFields).toContain('uid');
    expect(hit.fields).not.toContain('a');
  });

  test.each(['123456', '12345678901234567890'])('a pixel_id of %s matches', (pixel) => {
    expect(sgtmHits(req(at('/s', enc(withMeta({ pixel_id: pixel })))))).toHaveLength(1);
  });

  test('a tracker list entry for the host and path does not take the request', () => {
    const entry: TrackerEntry = { vendor: 'pw-tracker', host: 'shop.example', paths: ['/s'], source: 'https://docs.example.com/a' };
    const hits = decodeRequest(req(at('/s', enc(PAYLOAD))), undefined, [entry]);
    expect(hits.map((h) => h.vendor)).toEqual(['meta-sgtm']);
  });

  test('the page and referrer fields', () => {
    expect(PAGE_FIELDS['meta-sgtm'].page).toEqual(['page_location']);
    expect(PAGE_FIELDS['meta-sgtm'].referrer).toEqual(['page_referrer']);
  });

  test('no value of the payload is in fields', () => {
    const hit = sgtmHits(req(`${at('/s', enc(PAYLOAD))}&uid=pw-user-0001`))[0]!;
    const text = JSON.stringify([hit.fields, hit.idFields]);
    for (const value of ['evt-12345678', PAYLOAD.meta_data._fbp, PAYLOAD.meta_data._fbc, PAYLOAD.user_agent, PAYLOAD.page_location, 'pw-user-0001']) {
      expect(text).not.toContain(value);
    }
  });

  test('clickIdsOf gives the fbp and fbc of the payload', () => {
    expect(clickIdsOf(req(at('/s', enc(PAYLOAD))))).toEqual([{ fbp: PAYLOAD.meta_data._fbp, fbc: PAYLOAD.meta_data._fbc }]);
  });
});

describe('a request that only looks like it', () => {
  const good = req(at('/s', enc(PAYLOAD)));

  test('the matching request matches', () => {
    expect(sgtmHits(good)).toHaveLength(1);
  });

  const cases: [string, string][] = [
    ['a query that is not a', 'https://shop.example/s?q=shoes'],
    ['no query', 'https://shop.example/s'],
    ['a that is not base64', 'https://shop.example/s?a=not*base64!'],
    ['base64 of plain text', at('/s', enc('just some text'))],
    ['base64 of a JSON array', at('/s', enc([PAYLOAD]))],
    ['base64 of cut JSON', at('/s', enc(JSON.stringify(PAYLOAD).slice(0, 60)))],
    ['no event_name', at('/s', enc(without(PAYLOAD, 'event_name')))],
    ['an empty event_name', at('/s', enc({ ...PAYLOAD, event_name: '' }))],
    ['a numeric event_name', at('/s', enc({ ...PAYLOAD, event_name: 12345678 }))],
    ['no event_id', at('/s', enc(without(PAYLOAD, 'event_id')))],
    ['an empty event_id', at('/s', enc({ ...PAYLOAD, event_id: '' }))],
    ['a numeric event_id', at('/s', enc({ ...PAYLOAD, event_id: 12345678 }))],
    ['no meta_data', at('/s', enc(without(PAYLOAD, 'meta_data')))],
    ['a numeric pixel_id', at('/s', enc(withMeta({ pixel_id: 100000000000001 })))],
    ['a pixel_id with a letter', at('/s', enc(withMeta({ pixel_id: '10000000000000a' })))],
    ['a pixel_id of 5 digits', at('/s', enc(withMeta({ pixel_id: '12345' })))],
    ['a pixel_id of 21 digits', at('/s', enc(withMeta({ pixel_id: '123456789012345678901' })))],
    ['the path /ss', at('/ss', enc(PAYLOAD))],
    ['the path /s/x', at('/s/x', enc(PAYLOAD))],
    ['the path /S', at('/S', enc(PAYLOAD))],
  ];

  test.each(cases)('%s gives no hit and is no collection endpoint', (_name, url) => {
    expect(url).not.toBe(good.url);
    const u = new URL(url);
    const g = new URL(good.url);
    const a = u.searchParams.get('a');
    const ga = g.searchParams.get('a')!;
    if (u.pathname !== g.pathname) {
      expect(a).toBe(ga);
    } else if (a !== null && a !== ga) {
      expect(u.search).not.toBe(g.search);
      const text = Buffer.from(a, 'base64').toString();
      expect(text).not.toBe(Buffer.from(ga, 'base64').toString());
      let parsed: Record<string, unknown> | undefined;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // plain text or cut JSON: the text check above is the whole check
      }
      if (parsed && !Array.isArray(parsed)) {
        const keys = new Set([...Object.keys(parsed), ...Object.keys(PAYLOAD)]);
        const changed = [...keys].filter((k) => JSON.stringify(parsed[k]) !== JSON.stringify((PAYLOAD as Record<string, unknown>)[k]));
        expect(changed).toHaveLength(1);
      }
    } else {
      expect(u.pathname).toBe(g.pathname);
    }
    const r = req(url);
    expect(hitsOf(r)).toEqual([]);
    expect(isCollectionEndpoint(r, [])).toBe(false);
    expect(clickIdsOf(r)).toEqual([]);
  });

  test('a case differs from the matching request in the point it names only', () => {
    const noMeta = cases.find(([n]) => n === 'no meta_data')![1];
    expect(new URL(noMeta).pathname).toBe(new URL(good.url).pathname);
    expect(Buffer.from(new URL(noMeta).searchParams.get('a')!, 'base64').toString()).not.toContain('meta_data');
    expect(Buffer.from(new URL(good.url).searchParams.get('a')!, 'base64').toString()).toContain('meta_data');
    const wrongPath = cases.find(([n]) => n === 'the path /ss')![1];
    expect(new URL(wrongPath).searchParams.get('a')).toBe(new URL(good.url).searchParams.get('a'));
  });
});

describe('personal fields', () => {
  const SIX = ['address', 'email', 'firstname', 'lastname', 'phone', 'postcode'];
  const VALUES = {
    email: 'pwvalue-mailbox',
    phone: 'pwvalue-telephone',
    firstname: 'pwvalue-given',
    lastname: 'pwvalue-family',
    address: 'pwvalue-street',
    postcode: 'pwvalue-zone',
  };
  const HEX = 'a'.repeat(32) + 'b'.repeat(32);
  const payloadText = (extra: Record<string, unknown>) => JSON.stringify({ ...PAYLOAD, ...extra });
  const oneHit = (r: Request) => {
    const hits = sgtmHits(r);
    expect(hits).toHaveLength(1);
    return hits[0]!;
  };
  const viaPayload = (extra: Record<string, unknown>) => {
    const text = payloadText(extra);
    return { text, hit: oneHit(req(at('/s', enc(text)))) };
  };

  test('six raw top-level strings are listed by name and hold no value', () => {
    const { text, hit } = viaPayload(VALUES);
    for (const v of Object.values(VALUES)) expect(text).toContain(v);
    expect(hit.idFields).toEqual(SIX);
    for (const v of Object.values(VALUES)) expect(JSON.stringify(hit)).not.toContain(v);
    expect(Object.keys(hit).sort()).toEqual(Object.keys(viaPayload({}).hit).sort());
  });

  test.each([
    ['false', false],
    ['null', null],
    ['an empty string', ''],
    ['a blank string', '  '],
    ['a number', 12345],
    ['an object', { a: 'pwvalue-inner' }],
  ])('a raw phone counts and email as %s does not', (_n, bad) => {
    const { text, hit } = viaPayload({ phone: 'pwvalue-telephone', email: bad });
    const sent = JSON.parse(text) as Record<string, unknown>;
    expect(sent.phone).toBe('pwvalue-telephone');
    expect(sent.email).toEqual(bad);
    expect(hit.idFields).toEqual(['phone']);
  });

  test('a raw email that is nested, in a query parameter, in a POST body or under another name is not listed', () => {
    const base = enc(payloadText({ phone: 'pwvalue-telephone' }));
    const payloadOf = (r: Request) => JSON.parse(Buffer.from(new URL(r.url).searchParams.get('a')!, 'base64').toString()) as Record<string, unknown> & { customer?: { email?: unknown } };
    const nested = req(at('/s', enc(payloadText({ phone: 'pwvalue-telephone', customer: { email: 'pwvalue-mailbox' } }))));
    const query = req(`${at('/s', base)}&email=pwvalue-mailbox`);
    const body = req(at('/s', base), { method: 'POST', postData: 'email=pwvalue-mailbox' });
    const other = req(at('/s', enc(payloadText({ phone: 'pwvalue-telephone', city: 'pwvalue-town' }))));
    expect(payloadOf(nested).customer?.email).toBe('pwvalue-mailbox');
    expect(payloadOf(nested).email).toBeUndefined();
    expect(new URL(query.url).searchParams.get('email')).toBe('pwvalue-mailbox');
    expect(payloadOf(query).email).toBeUndefined();
    expect(new URLSearchParams(body.postData!).get('email')).toBe('pwvalue-mailbox');
    expect(payloadOf(body).email).toBeUndefined();
    expect(payloadOf(other).city).toBe('pwvalue-town');
    for (const r of [nested, query, body, other]) expect(payloadOf(r).phone).toBe('pwvalue-telephone');
    for (const r of [nested, query, body, other]) expect(oneHit(r).idFields).toEqual(['phone']);
    expect(viaPayload({ phone: 'pwvalue-telephone', email: 'pwvalue-mailbox' }).hit.idFields).toEqual(['email', 'phone']);
  });

  test.each([false, null, '', '  ', 12345, { a: 'x' }])('all six set to %j list nothing', (bad) => {
    const { text, hit } = viaPayload(Object.fromEntries(SIX.map((n) => [n, bad])));
    const sent = JSON.parse(text) as Record<string, unknown>;
    for (const n of SIX) expect(sent[n]).toEqual(bad);
    expect(hit.idFields).toEqual([]);
  });

  test('64 hex characters stay listed by name in a query parameter, a POST body and a nested field', () => {
    const base = enc(payloadText({}));
    expect(oneHit(req(`${at('/s', base)}&email=${HEX}`)).idFields).toEqual(['email']);
    expect(oneHit(req(at('/s', base), { method: 'POST', postData: `email=${HEX}` })).idFields).toEqual(['email']);
    expect(viaPayload({ customer: { email: HEX } }).hit.idFields).toEqual(['customer.email']);
  });
});
