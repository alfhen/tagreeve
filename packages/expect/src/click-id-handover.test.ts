import { createHash } from 'node:crypto';
import { newId, type Hit, type Request } from '@tagreeve/core';
import { decodeRequest } from '@tagreeve/decoders';
import { describe, expect, test } from 'vitest';
import { clickIdHandover } from './click-id-handover.ts';
import { evaluate } from './evaluate.ts';
import { parseScenario } from './scenario.ts';

const G_A = 'TEST-GCLID-AAAA-0001';
const G_B = 'TEST-GCLID-BBBB-0002';
const G_C = 'TEST-GCLID-CCCC-0003';
const P_A = 'fb.1.1700000000.TEST-FBP-AAAA';
const P_B = 'fb.1.1700000000.TEST-FBP-BBBB';
const C_A = 'fb.1.1700000000.TEST-FBC-AAAA';
const C_B = 'fb.1.1700000000.TEST-FBC-BBBB';

type Kind = 'ga4' | 'ads' | 'meta' | 'capi' | 'gateway' | 'metaSgtm';

interface Spec {
  kind?: Kind;
  main?: boolean;
  host?: string;
  port?: number;
  gclid?: string;
  fbp?: string;
  fbc?: string;
  gcs?: string;
  noFrame?: boolean;
  server?: boolean;
}

function build(spec: Spec, n: number): { hit: Hit; request: Request } {
  const kind = spec.kind ?? 'ga4';
  const page = `http://${spec.host ?? 'shop.test'}${spec.port ? `:${spec.port}` : ''}/product`;
  let url: string;
  let method = 'GET';
  let postData: string | null = null;
  if (kind === 'ga4') {
    url = `https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001&cid=1.2&en=page_view&dl=${encodeURIComponent(page)}${spec.gclid ? `&gclid=${spec.gclid}` : ''}${spec.gcs ? `&gcs=${spec.gcs}` : ''}`;
  } else if (kind === 'ads') {
    url = `https://www.googleadservices.com/pagead/conversion/000000001/?dl=${encodeURIComponent(page)}${spec.gclid ? `&gclid=${spec.gclid}` : ''}${spec.gcs ? `&gcs=${spec.gcs}` : ''}`;
  } else if (kind === 'meta') {
    url = `https://www.facebook.com/tr/?id=100000000000001&ev=PageView&dl=${encodeURIComponent(page)}${spec.fbp ? `&fbp=${spec.fbp}` : ''}${spec.fbc ? `&fbc=${spec.fbc}` : ''}`;
  } else if (kind === 'metaSgtm') {
    const payload = { event_name: 'PageView', event_id: 'evt-12345678', page_location: page, meta_data: { pixel_id: '100000000000001', _fbp: spec.fbp, _fbc: spec.fbc } };
    url = `https://shop.test/s?a=${encodeURIComponent(Buffer.from(JSON.stringify(payload)).toString('base64'))}`;
  } else if (kind === 'gateway') {
    url = 'https://gw.example.com/events';
    method = 'POST';
    postData = JSON.stringify({ event_name: 'PageView', 'fb.pixel_id': '100000000000001', 'fb.fbp': spec.fbp, 'fb.clickID': spec.fbc, website_context: { location: page } });
  } else {
    url = 'https://graph.facebook.com/v21.0/100000000000001/events?access_token=pw-fixture-access-token';
    method = 'POST';
    postData = JSON.stringify({ data: [{ event_name: 'PageView', event_source_url: page, user_data: { fbp: spec.fbp, fbc: spec.fbc } }] });
  }
  const request: Request = {
    type: 'request',
    id: newId('request'),
    runId: newId('run'),
    stepId: null,
    t: 1_800_000_000_000,
    method,
    url,
    resourceType: 'fetch',
    frameUrl: page,
    initiator: null,
    headers: {},
    postData,
    outcome: 'stubbed',
    ...(spec.noFrame ? {} : { frame: { main: spec.main ?? true, n: spec.main === false ? 2 : 1 } }),
    ...(spec.server ? { captured: 'serverContainer' as const } : {}),
  };
  const [hit] = decodeRequest(request, () => `hit_FIXED${n}` as Hit['id']);
  return { hit: hit!, request };
}

function run(specs: Spec[]) {
  const built = specs.map((s, n) => build(s, n));
  const hits = built.map((b) => b.hit);
  const requests = new Map(built.map((b) => [b.request.id as string, b.request]));
  return { hits, requests, result: clickIdHandover(hits, requests), records: [...hits, ...requests.values()] };
}

const main: Spec = { main: true, host: 'shop.test' };
const sub: Spec = { main: false, host: 'shop.test' };

describe.each([
  ['gclid', 'ga4' as Kind, G_A, G_B],
  ['fbc', 'meta' as Kind, C_A, C_B],
  ['fbp', 'meta' as Kind, P_A, P_B],
])('%s', (name, kind, a, b) => {
  const spec = (base: Spec, value: string): Spec => ({ ...base, kind, [name]: value });

  test('one value in both contexts passes', () => {
    const { hits, requests, result } = run([spec(main, a), spec(sub, a)]);
    for (const r of requests.values()) expect(r.url).toContain(a);
    expect(hits).toHaveLength(2);
    expect(result?.pass).toBe(true);
    expect(result?.message).toContain(name);
    expect(result?.message).toContain('no difference');
  });

  test('a different sub-frame value warns, names the ID and both contexts, and says differs', () => {
    const { hits, requests, result } = run([spec(main, a), spec(sub, b)]);
    for (const r of requests.values()) expect(r.url).toMatch(new RegExp(`${a}|${b}`));
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain(name);
    expect(result?.message).toContain('main frame on shop.test');
    expect(result?.message).toContain('sub frame on shop.test');
    expect(result?.message).toContain('differs');
    expect(result?.message).not.toContain('lost');
    expect(result?.evidence).toEqual(hits.map((h) => h.id));
  });
});

describe('fbc is compared by its fbclid part', () => {
  const T = 'TEST-FBCLID-AAAA';
  const fbc = (index: number, time: number, tail = T) => `fb.${index}.${time}.${tail}`;
  const meta = (base: Spec, value: string): Spec => ({ ...base, kind: 'meta', fbc: value });

  test('a pixel and a sub-frame hit with one fbclid and two creation times pass', () => {
    const { requests, result } = run([meta(main, fbc(1, 1700000000000)), meta(sub, fbc(1, 1700000005000))]);
    expect([...requests.values()].map((r) => r.url).join('\n')).toContain('1700000005000');
    expect(result?.pass).toBe(true);
    expect(result?.message).not.toContain('fbc differs');
  });

  test('a different subdomain index passes', () => {
    expect(run([meta(main, fbc(1, 1700000000000)), meta(sub, fbc(2, 1700000000000))]).result?.pass).toBe(true);
  });

  test('a browser-sent Conversions API call and a pixel pass', () => {
    const { result } = run([meta(main, fbc(1, 1700000000000)), { ...sub, kind: 'capi', fbc: fbc(1, 1700000005000) }]);
    expect(result?.pass).toBe(true);
  });

  test('a dotted fbclid part is compared whole', () => {
    expect(run([meta(main, fbc(1, 1700000000000, `${T}.Z`)), meta(sub, fbc(1, 1700000005000, `${T}.Z`))]).result?.pass).toBe(true);
    expect(run([meta(main, fbc(1, 1700000000000, `${T}.Z`)), meta(sub, fbc(1, 1700000005000, T))]).result?.pass).toBe(false);
  });

  test.each([
    ['the same time', 1700000000000],
    ['another time', 1700000005000],
  ])('two fbclids warn with %s', (_, time) => {
    const { result } = run([meta(main, fbc(1, 1700000000000)), meta(sub, fbc(1, time, 'TEST-FBCLID-BBBB'))]);
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('fbc differs');
  });

  test.each([
    ['prefix', `xx.1.1700000000000.${T}`, `xx.1.1700000005000.${T}`],
    ['index', `fb.a.1700000000000.${T}`, `fb.a.1700000005000.${T}`],
    ['time', `fb.1.T1700000000000.${T}`, `fb.1.T1700000005000.${T}`],
    ['empty fbclid', 'fb.1.1700000000000.', 'fb.1.1700000005000.'],
  ])('a malformed %s is compared whole', (_, a, b) => {
    expect(run([meta(main, a), meta(sub, b)]).result?.message).toContain('fbc differs');
    expect(run([meta(main, a), meta(sub, a)]).result?.pass).toBe(true);
  });

  test('fbp is compared whole', () => {
    const { result } = run([{ ...main, kind: 'meta', fbp: fbc(1, 1700000000000) }, { ...sub, kind: 'meta', fbp: fbc(1, 1700000005000) }]);
    expect(result?.message).toContain('fbp differs');
  });
});

describe('across vendors', () => {
  test('gclid from a ga4 hit and a google-ads hit is one ID: equal values pass', () => {
    const { hits, result } = run([{ ...main, kind: 'ga4', gclid: G_A }, { ...sub, kind: 'ads', gclid: G_A }]);
    expect(hits.map((h) => h.vendor)).toEqual(['ga4', 'google-ads']);
    expect(result?.pass).toBe(true);
    expect(result?.message).toContain('gclid');
    expect(result?.message).toContain('no difference');
  });

  test('different values warn', () => {
    const { hits, result } = run([{ ...main, kind: 'ga4', gclid: G_A }, { ...sub, kind: 'ads', gclid: G_B }]);
    expect(hits.map((h) => h.vendor)).toEqual(['ga4', 'google-ads']);
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('gclid');
  });

  test('fbp from a meta hit and a browser-sent capi request is one ID', () => {
    const { hits, result } = run([{ ...main, kind: 'meta', fbp: P_A }, { ...sub, kind: 'capi', fbp: P_A }]);
    expect(hits.map((h) => h.vendor)).toEqual(['meta', 'meta-capi']);
    expect(result?.pass).toBe(true);
    expect(result?.message).toContain('fbp');
  });
});

describe('a context with two values of one ID', () => {
  const twoInMain = (subValue: string) => {
    const out = run([{ ...main, gclid: G_A }, { ...main, gclid: G_B }, { ...sub, gclid: subValue }]);
    const [m1, m2, s] = [...out.requests.values()];
    expect(m1!.url).toContain(G_A);
    expect(m2!.url).toContain(G_B);
    expect(s!.url).toContain(subValue);
    expect(out.hits).toHaveLength(3);
    return out.result;
  };

  test('the sub frame sends the second value: pass', () => {
    const result = twoInMain(G_B);
    expect(result?.pass).toBe(true);
    expect(result?.message).toContain('gclid');
    expect(result?.message).toContain('no difference');
  });

  test('the sub frame sends the first value: pass', () => {
    expect(twoInMain(G_A)?.pass).toBe(true);
  });

  test('the sub frame sends a third value: warn', () => {
    const result = twoInMain(G_C);
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('gclid');
    expect(result?.message).toContain('main frame on shop.test');
    expect(result?.message).toContain('sub frame on shop.test');
  });
});

describe('one context only', () => {
  test('gclid in the main frame only passes and says the handover was not judged', () => {
    const { hits, requests, result } = run([{ ...main, gclid: G_A }, { ...sub }]);
    expect(hits).toHaveLength(2);
    expect([...requests.values()][0]!.url).toContain(G_A);
    expect(result?.pass).toBe(true);
    expect(result?.message).toContain('gclid was seen in one context only');
    expect(result?.message).toContain('so the click ID handover was not judged');
  });

  test('names the compared ID and the one seen in one context only', () => {
    const { hits, result } = run([
      { ...main, gclid: G_A },
      { ...sub, gclid: G_A },
      { ...main, kind: 'meta', fbp: P_A },
    ]);
    expect(hits).toHaveLength(3);
    expect(result?.pass).toBe(true);
    expect(result?.message).toMatch(/no difference in gclid\./);
    expect(result?.message).toContain('fbp was seen in one context only and not judged');
  });

  test('a run with no click ID has no result', () => {
    const { hits, result, records } = run([{ ...main }, { ...sub }, { ...main, kind: 'meta' }, { ...sub, kind: 'meta' }]);
    expect(hits).toHaveLength(4);
    expect(result).toBeUndefined();
    expect(evaluate(records, parseScenario('start: /')).some((r) => r.expectation === 'builtin: clickIdHandover')).toBe(false);
  });
});

describe('the context key', () => {
  test('a different host is another context', () => {
    const { hits, result } = run([
      { main: true, host: 'shop.test', gclid: G_A },
      { main: true, host: 'checkout.test', gclid: G_B },
    ]);
    expect(hits).toHaveLength(2);
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('main frame on shop.test');
    expect(result?.message).toContain('main frame on checkout.test');
  });

  test('the same host with another port is one context', () => {
    const { hits, requests, result } = run([
      { main: true, host: 'shop.test', gclid: G_A },
      { main: true, host: 'shop.test', port: 8080, gclid: G_B },
    ]);
    expect(hits).toHaveLength(2);
    expect(hits.map((h) => new URL(h.page!).host)).toEqual(['shop.test', 'shop.test:8080']);
    const urls = [...requests.values()].map((r) => r.url);
    expect(urls[0]).toContain(G_A);
    expect(urls[1]).toContain(G_B);
    expect(result?.pass).toBe(true);
    expect(result?.message).toContain('gclid was seen in one context only');
  });
});

describe('which hits are compared', () => {
  const warn: Spec[] = [{ ...main, gclid: G_A }, { ...sub, gclid: G_B }];

  test('the base case warns', () => {
    expect(run(warn).result?.pass).toBe(false);
  });

  test('a hit whose ads consent is denied is left out, although analytics is granted', () => {
    const { hits, result } = run([warn[0]!, { ...warn[1]!, gcs: 'G101' }]);
    expect(hits[1]!.consent).toMatchObject({ ads: 'denied', analytics: 'granted' });
    expect(hits[1]!.params.tid).toBeDefined();
    expect(result?.pass).toBe(true);
  });

  test('a hit whose analytics consent alone is denied is still compared', () => {
    const { hits, result } = run([warn[0]!, { ...warn[1]!, gcs: 'G110' }]);
    expect(hits[1]!.consent).toMatchObject({ ads: 'granted', analytics: 'denied' });
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('gclid');
  });

  test('a server request with no frame is left out', () => {
    const { hits, requests, result } = run([warn[0]!, { ...warn[1]!, noFrame: true }]);
    expect(hits).toHaveLength(2);
    expect([...requests.values()][1]!.url).toContain(G_B);
    expect(result?.pass).toBe(true);
  });

  test('a server-container hit is left out by evaluate', () => {
    const { records } = run([warn[0]!, { ...warn[1]!, server: true }]);
    const r = evaluate(records, parseScenario('start: /')).find((x) => x.expectation === 'builtin: clickIdHandover');
    expect(r?.pass).toBe(true);
    const both = evaluate(run(warn).records, parseScenario('start: /')).find((x) => x.expectation === 'builtin: clickIdHandover');
    expect(both?.pass).toBe(false);
    expect(both?.severity).toBe('warn');
  });

  test('a browser-sent capi request is compared, one with no frame is not', () => {
    const base: Spec = { ...main, kind: 'meta', fbp: P_A };
    const { hits, result } = run([base, { main: false, host: 'pay.test', kind: 'capi', fbp: P_B }]);
    expect(hits.map((h) => h.vendor)).toEqual(['meta', 'meta-capi']);
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('fbp');
    const off = run([base, { main: false, host: 'pay.test', kind: 'capi', fbp: P_B, noFrame: true }]);
    expect(off.hits).toHaveLength(2);
    expect([...off.requests.values()][1]!.postData).toContain(P_B);
    expect(off.result?.pass).toBe(true);
  });
});

describe('only the names gclid, fbp and fbc are read', () => {
  test('fbp in one context and fbc in the other are not compared', () => {
    const { hits, requests, result } = run([
      { ...main, kind: 'meta', fbp: P_A },
      { ...sub, kind: 'meta', fbc: P_A },
    ]);
    expect(hits).toHaveLength(2);
    const urls = [...requests.values()].map((r) => r.url);
    expect(urls[0]).toContain(`fbp=${P_A}`);
    expect(urls[1]).toContain(`fbc=${P_A}`);
    expect(result?.pass).toBe(true);
    expect(result?.message).toContain('fbc and fbp were each seen in one context only');
  });
});

describe('no value in the result', () => {
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');

  test.each([
    ['gclid', 'ga4' as Kind, G_A, G_B],
    ['fbp', 'meta' as Kind, P_A, P_B],
    ['fbc', 'meta' as Kind, C_A, C_B],
  ])('%s warning and pass', (name, kind, a, b) => {
    const specs = (second: string): Spec[] => [{ ...main, kind, [name]: a }, { ...sub, kind, [name]: second }];
    for (const second of [b, a]) {
      const { requests, result } = run(specs(second));
      const urls = [...requests.values()].map((r) => r.url).join('\n');
      for (const v of [a, second]) {
        expect(urls).toContain(v);
        for (const secret of [v, sha(v), v.slice(0, 12)]) {
          expect(result!.message).not.toContain(secret);
          expect(JSON.stringify(result!.evidence)).not.toContain(secret);
        }
        const numbers = (result!.message.match(/\d+/g) ?? []).map(Number);
        expect(numbers).not.toContain(v.length);
      }
    }
  });
});

describe('a gateway hit', () => {
  const gatewayHit = (base: Spec, fbc: string): Spec => ({ ...base, kind: 'gateway', fbc });
  const pixel = (base: Spec, fbc: string): Spec => ({ ...base, kind: 'meta', fbc });

  test('with another fbclid than a pixel hit warns, and the evidence holds the gateway hit', () => {
    const { hits, requests, result } = run([pixel(main, C_A), gatewayHit(sub, C_B)]);
    expect(hits.map((h) => h.vendor)).toEqual(['meta', 'meta-gateway']);
    expect([...requests.values()].find((r) => r.id === hits[1]!.requestId)!.postData).toContain(C_B);
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('fbc differs');
    expect(result?.evidence).toContain(hits[1]!.id);
  });

  test('with the same fbclid passes', () => {
    const { hits, result } = run([pixel(main, C_A), gatewayHit(sub, C_A)]);
    expect(hits[1]!.vendor).toBe('meta-gateway');
    expect(result?.pass).toBe(true);
  });
});

describe('a meta-sgtm hit', () => {
  const sgtmHit = (base: Spec, fbp: string, fbc: string): Spec => ({ ...base, kind: 'metaSgtm', fbp, fbc });
  const pixel = (base: Spec, fbp: string, fbc: string): Spec => ({ ...base, kind: 'meta', fbp, fbc });
  const decoded = (request: Request): Record<string, string> => (JSON.parse(Buffer.from(new URL(request.url).searchParams.get('a')!, 'base64').toString()) as { meta_data: Record<string, string> }).meta_data;

  test('with the same fbp and fbc as a pixel hit passes', () => {
    const { hits, result } = run([pixel(main, P_A, C_A), sgtmHit(sub, P_A, C_A)]);
    expect(hits.map((h) => h.vendor)).toEqual(['meta', 'meta-sgtm']);
    expect(result?.pass).toBe(true);
  });

  test('with only the fbc changed names fbc, and the evidence holds the hit', () => {
    const { hits, requests, result } = run([pixel(main, P_A, C_A), sgtmHit(sub, P_A, C_B)]);
    const meta = decoded([...requests.values()][1]!);
    expect(meta._fbp).toBe(P_A);
    expect(meta._fbc).toBe(C_B);
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('fbc differs');
    expect(result?.message).not.toContain('fbp differs');
    expect(result?.evidence).toContain(hits[1]!.id);
  });

  test('with only the fbp changed names fbp, and the evidence holds the hit', () => {
    const { hits, requests, result } = run([pixel(main, P_A, C_A), sgtmHit(sub, P_B, C_A)]);
    const meta = decoded([...requests.values()][1]!);
    expect(meta._fbp).toBe(P_B);
    expect(meta._fbc).toBe(C_A);
    expect(result?.pass).toBe(false);
    expect(result?.message).toContain('fbp differs');
    expect(result?.message).not.toContain('fbc differs');
    expect(result?.evidence).toContain(hits[1]!.id);
  });

  test('the same hit under the vendor sgtm is not compared', () => {
    const { hits, requests, result } = run([pixel(main, P_A, C_A), sgtmHit(sub, P_A, C_B)]);
    expect(result?.message).toContain('fbc differs');
    const asSgtm = hits.map((h, i) => (i === 1 ? { ...h, vendor: 'sgtm' } : h));
    expect(asSgtm[1]!.requestId).toBe(hits[1]!.requestId);
    const other = clickIdHandover(asSgtm, requests);
    expect(other?.message ?? '').not.toContain('fbc differs');
    expect(other?.evidence ?? []).not.toContain(hits[1]!.id);
  });
});
