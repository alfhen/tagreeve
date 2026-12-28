import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  createIdentity,
  hashEmail,
  hashPhone,
  newId,
  readRun,
  type ConsentState,
  type DataLayerEvent,
  type Flag,
  type Hit,
  type Request,
  type Run,
  type Step,
  VENDOR_NAMES,
} from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { decodeRequest, encodedQueryValues } from '@tagreeve/decoders';
import { HASH_REQUIRED_VENDORS, effectiveConsentAt, epochForHit, evaluate, findForeignData, placeHitsInEpochs, type EvalEpoch, type ExceptionReport } from './evaluate.ts';
import { parseScenario } from './scenario.ts';
import { README_SCENARIO } from './readme-scenario.ts';

const runId = newId('run');
const PAGE = 'http://localhost:3000/products/fake-tee';
const SANDBOX = 'http://localhost:3000/web-pixels@0.0.0-fixture/sandbox/modern/';
const identity = createIdentity(1);

const allUnknown = { analytics: 'unknown', ads: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} } as const;
const denied = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied', raw: { gcs: 'G100' } } as const;
const granted = { analytics: 'granted', ads: 'granted', adUserData: 'granted', adPersonalization: 'granted', raw: { gcs: 'G111' } } as const;

function request(over: Partial<Request> = {}): Request {
  return {
    type: 'request', id: newId('request'), runId, stepId: null, t: 0, method: 'GET',
    url: 'http://127.0.0.1:9000/collect', resourceType: 'image', frameUrl: PAGE, initiator: null,
    headers: {}, postData: null, outcome: 'stubbed', ...over,
  };
}

function hit(over: Partial<Hit> = {}, req: Partial<Request> = {}): { hit: Hit; req: Request } {
  const r = request({ t: over.t ?? 0, ...req });
  return {
    req: r,
    hit: {
      type: 'hit', id: newId('hit'), runId, stepId: null, requestId: r.id, t: 0, vendor: 'ga4', event: 'page_view',
      consent: allUnknown, ids: {}, page: PAGE, transport: 'image', params: {}, ...over,
    },
  };
}

function labelFor(state: ConsentState | 'undecided'): EvalEpoch['label'] {
  if (state === 'undecided') return 'undecided';
  const known = [state.analytics, state.ads, state.adUserData, state.adPersonalization].filter((v) => v !== 'unknown');
  if (known.length > 0 && known.every((v) => v === 'granted')) return 'granted';
  if (known.length > 0 && known.every((v) => v === 'denied')) return 'denied';
  return 'mixed';
}

function epoch(startT: number, endT: number | null, state: ConsentState | 'undecided', label = labelFor(state)): EvalEpoch {
  return { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT, endT, source: 'test', label, ...(label === 'withdrawn' && state !== 'undecided' ? { outcome: labelFor(state) as 'granted' | 'denied' | 'mixed' } : {}), state: state === 'undecided' ? allUnknown : state };
}

const UNDECIDED_THEN_ACCEPT = [epoch(0, 1000, 'undecided'), epoch(1000, null, granted)];

function run(yaml: string, records: unknown[]) {
  const flat = records.flatMap((r) => (r && typeof r === 'object' && 'hit' in r ? [(r as { hit: Hit }).hit, (r as unknown as { req: Request }).req] : [r]));
  return evaluate(flat as never, parseScenario(yaml), { identity });
}

function rule(yaml: string, records: unknown[]) {
  return run(`start: /\n${yaml}`, records)[0]!;
}

test('README example: user_id present while analytics denied fails, with the hit as evidence', () => {
  const bad = hit({ consent: denied, ids: { user_id: true, client_id: true }, t: 100 });
  const ok1 = hit({ consent: denied, ids: { client_id: true }, t: 200 });
  const ok2 = hit({ consent: denied, ids: { client_id: true }, t: 300 });
  const results = run(README_SCENARIO, [bad, ok1, ok2, epoch(0, null, 'undecided')]);
  const [noPre, noUid, pageViews] = results;
  expect(noPre!.pass).toBe(true);
  expect(noUid!.pass).toBe(false);
  expect(noUid!.evidence).toEqual([bad.hit.id]);
  expect(noUid!.message).toContain('Expected no matching hits');
  expect(noUid!.message).toContain('found 1 matching hit');
  expect(pageViews!.pass).toBe(true);
  expect(pageViews!.evidence).toHaveLength(3);
});

test('README example passes when user_id is absent and a vendor fires only after consent', () => {
  const recorded = { fields: [], idFields: [], fieldsComplete: true };
  const afterAccept = hit({ vendor: 'meta', t: 2000, ...recorded });
  const results = run(README_SCENARIO, [
    afterAccept, hit({ consent: denied, t: 10, ...recorded }), hit({ consent: denied, t: 20, ...recorded }), ...UNDECIDED_THEN_ACCEPT,
  ]);
  expect(results.every((r) => r.pass)).toBe(true);
});

test('README example fails must when only one page_view is seen', () => {
  const results = run(README_SCENARIO, [hit({ consent: denied }), epoch(0, null, 'undecided')]);
  const must = results[2]!;
  expect(must.pass).toBe(false);
  expect(must.message).toContain('Expected >=2 matching hits');
  expect(must.message).toContain('found 1');
});

test('ids.user_id per consent state', () => {
  const g = hit({ consent: granted, ids: { user_id: true } });
  const d = hit({ consent: denied, ids: { client_id: true } });
  const recs = [g, d];
  expect(rule(`expect:\n  must:\n    - { ids.user_id: present, consent.analytics: granted }`, recs).pass).toBe(true);
  expect(rule(`expect:\n  mustNot:\n    - { ids.user_id: present, consent.analytics: denied }`, recs).pass).toBe(true);
  expect(rule(`expect:\n  mustNot:\n    - { ids.user_id: present }`, recs).pass).toBe(false);
  expect(rule(`expect:\n  must:\n    - { ids.user_id: absent, consent.analytics: denied }`, recs).pass).toBe(true);
});

test('ids with an exact value', () => {
  const h = hit({ ids: { em: 'abc' } as never });
  expect(rule(`expect:\n  must:\n    - { ids.em: abc }`, [h]).pass).toBe(true);
  expect(rule(`expect:\n  must:\n    - { ids.em: xyz }`, [h]).pass).toBe(false);
});

test('vendor, event, transport, params and page filters', () => {
  const a = hit({ vendor: 'ga4', event: 'purchase', transport: 'beacon', params: { cu: 'USD' } });
  const b = hit({ vendor: 'meta', event: 'Purchase', page: SANDBOX });
  const recs = [a, b];
  const pass = (f: string) => rule(`expect:\n  must:\n    - ${f}`, recs).pass;
  expect(pass('{ vendor: ga4 }')).toBe(true);
  expect(pass('{ vendor: [meta, sgtm] }')).toBe(true);
  expect(pass('{ vendor: sgtm }')).toBe(false);
  expect(pass('{ event: purchase }')).toBe(true);
  expect(pass('{ event: [nope, Purchase] }')).toBe(true);
  expect(pass('{ transport: beacon }')).toBe(true);
  expect(pass('{ transport: xhr }')).toBe(false);
  expect(pass('{ params.cu: USD }')).toBe(true);
  expect(pass('{ params.cu: EUR }')).toBe(false);
  expect(pass(`{ page: "${PAGE}" }`)).toBe(true);
  expect(pass('{ page: { matches: "sandbox" } }')).toBe(true);
  expect(pass('{ vendor: ga4, page: { matches: "sandbox" } }')).toBe(false);
});

test('host and outcome filters read the request', () => {
  const a = hit({}, { url: 'http://127.0.0.1:9000/g/collect', outcome: 'stubbed' });
  const b = hit({ vendor: 'meta' }, { url: 'https://stape.example.com/x', outcome: 'passed' });
  const pass = (f: string) => rule(`expect:\n  must:\n    - ${f}`, [a, b]);
  expect(pass('{ host: "127.0.0.1:9000", outcome: stubbed }').evidence).toEqual([a.hit.id]);
  expect(pass('{ host: stape.example.com }').evidence).toEqual([b.hit.id]);
  expect(pass('{ outcome: passed }').evidence).toEqual([b.hit.id]);
  expect(pass('{ host: nowhere.example.com }').pass).toBe(false);
});

test('counts', () => {
  const recs = [hit(), hit(), hit()];
  const c = (v: string) => rule(`expect:\n  must:\n    - { vendor: ga4, count: "${v}" }`, recs).pass;
  expect(c('>=3')).toBe(true);
  expect(c('>=4')).toBe(false);
  expect(c('<4')).toBe(true);
  expect(c('<3')).toBe(false);
  expect(c('3')).toBe(true);
  expect(c('0')).toBe(false);
  expect(rule(`expect:\n  must:\n    - { vendor: sgtm, count: "0" }`, recs).pass).toBe(true);
});

test('before: consent covers other vendors in the first undecided epoch only', () => {
  const early = hit({ vendor: 'meta', t: 500 });
  const late = hit({ vendor: 'meta', t: 2000 });
  const q = `expect:\n  mustNot:\n    - { vendor: meta, before: consent }`;
  expect(rule(q, [late, ...UNDECIDED_THEN_ACCEPT]).pass).toBe(true);
  const r = rule(q, [early, late, ...UNDECIDED_THEN_ACCEPT]);
  expect(r.pass).toBe(false);
  expect(r.evidence).toEqual([early.hit.id]);
});

test('before: consent with a granted filter is flagged when the first epoch is decided', () => {
  const r = rule(`expect:\n  mustNot:\n    - { vendor: meta, consent.analytics: granted, before: consent }`, [epoch(1000, null, granted)]);
  expect(r.message).toContain('cannot match');
});

test('before: consent is false for a later undecided epoch', () => {
  const recs = [epoch(0, 100, 'undecided'), epoch(100, 200, granted), epoch(200, null, 'undecided')];
  expect(rule(`expect:\n  mustNot:\n    - { vendor: meta, before: consent }`, [hit({ vendor: 'meta', t: 300 }), ...recs]).pass).toBe(true);
});

test('grace window: a hit just before the boundary counts as after it', () => {
  const nearBoundary = hit({ vendor: 'meta', t: 960 });
  const q = `expect:\n  mustNot:\n    - { vendor: meta, before: consent }`;
  expect(rule(q, [nearBoundary, ...UNDECIDED_THEN_ACCEPT]).pass).toBe(true);
  const tooEarly = hit({ vendor: 'meta', t: 900 });
  expect(rule(q, [tooEarly, ...UNDECIDED_THEN_ACCEPT]).pass).toBe(false);
  const wide = evaluate([tooEarly.hit, ...UNDECIDED_THEN_ACCEPT] as never, parseScenario(`start: /\n${q}\noptions: { graceWindow: 200ms }`));
  expect(wide[0]!.pass).toBe(true);
});

test('before: consent uses time for Google hits', () => {
  const afterReject = [hit({ consent: denied, t: 5000 }), epoch(0, 1000, 'undecided'), epoch(1000, null, denied)];
  expect(rule(`expect:\n  mustNot:\n    - { vendor: ga4, before: consent }`, afterReject).pass).toBe(true);
  expect(rule(`expect:\n  must:\n    - { vendor: ga4, before: consent }`, afterReject).pass).toBe(false);
  const grantedEarly = hit({ consent: granted, t: 10 });
  const r = rule(`expect:\n  mustNot:\n    - { vendor: ga4, consent.analytics: granted, before: consent }`, [grantedEarly, ...UNDECIDED_THEN_ACCEPT]);
  expect(r.pass).toBe(false);
  expect(r.evidence).toEqual([grantedEarly.hit.id]);
  expect(rule(`expect:\n  must:\n    - { vendor: ga4, in: epoch(granted) }`, [grantedEarly, ...UNDECIDED_THEN_ACCEPT]).pass).toBe(true);
  expect(rule(`expect:\n  must:\n    - { vendor: ga4, in: epoch(undecided) }`, [grantedEarly, ...UNDECIDED_THEN_ACCEPT]).pass).toBe(true);
});

test('consent.* on a non-Google vendor falls back to the epoch', () => {
  const q = `expect:\n  mustNot:\n    - { vendor: meta, consent.ads: denied }`;
  const deniedEpochs = [epoch(0, 1000, 'undecided'), epoch(1000, null, denied)];
  const inDenied = hit({ vendor: 'meta', t: 2000 });
  const r = rule(q, [inDenied, ...deniedEpochs]);
  expect(r.pass).toBe(false);
  expect(r.evidence).toEqual([inDenied.hit.id]);
  expect(rule(q, [hit({ vendor: 'meta', t: 2000 }), ...UNDECIDED_THEN_ACCEPT]).pass).toBe(true);
  expect(rule(`expect:\n  must:\n    - { vendor: meta, consent.ads: granted }`, [hit({ vendor: 'meta', t: 2000 }), ...UNDECIDED_THEN_ACCEPT]).pass).toBe(true);
  expect(rule(q, [hit({ vendor: 'meta', t: 100 }), ...deniedEpochs]).pass).toBe(true);
});

test('Google hit without consent fields falls back to the epoch', () => {
  const q = `expect:\n  mustNot:\n    - { vendor: ga4, consent.analytics: denied }`;
  const recs = [hit({ t: 2000 }), epoch(0, 1000, 'undecided'), epoch(1000, null, denied)];
  expect(rule(q, recs).pass).toBe(false);
});

test('in: epoch(<state>) with accept then withdraw', () => {
  const recs = [epoch(0, 1000, 'undecided'), epoch(1000, 2000, granted), epoch(2000, null, denied)];
  const m = (t: number, sel: string) => rule(`expect:\n  must:\n    - { vendor: meta, in: "epoch(${sel})" }`, [hit({ vendor: 'meta', t }), ...recs]).pass;
  expect(m(500, 'undecided')).toBe(true);
  expect(m(500, 'granted')).toBe(false);
  expect(m(1500, 'granted')).toBe(true);
  expect(m(1500, 'analytics=granted')).toBe(true);
  expect(m(2500, 'denied')).toBe(true);
  expect(m(2500, 'ads=granted')).toBe(false);
});

test('without epochs a hit is undecided', () => {
  expect(rule(`expect:\n  must:\n    - { vendor: meta, before: consent }`, [hit({ vendor: 'meta' })]).pass).toBe(true);
});

test('after: <step label>', () => {
  const step: Step = { type: 'step', id: newId('step'), runId, index: 0, label: 'accept', startedAt: 900, endedAt: 1000 };
  const before = hit({ vendor: 'meta', t: 950 });
  const after = hit({ vendor: 'meta', t: 1500 });
  const q = `steps:\n  - { consent: accept, label: accept }\nexpect:\n  must:\n    - { vendor: meta, after: accept }`;
  const r = rule(q, [step, before, after]);
  expect(r.pass).toBe(true);
  expect(r.evidence).toEqual([after.hit.id]);
  const none = rule(`steps:\n  - { consent: accept, label: accept }\nexpect:\n  mustNot:\n    - { vendor: meta, after: accept }`, [step, before]);
  expect(none.pass).toBe(true);
  const missing = rule(q, [before]);
  expect(missing.pass).toBe(false);
  expect(missing.message).toContain('"accept"');
});

test('from: <step label> starts at the step start and includes its own hits', () => {
  const step: Step = { type: 'step', id: newId('step'), runId, index: 0, label: 'go', startedAt: 900, endedAt: 1000 };
  const own = hit({ vendor: 'meta', t: 950 });
  const earlier = hit({ vendor: 'meta', t: 899 });
  const later = hit({ vendor: 'meta', t: 1001 });
  const q = (key: string, kind = 'must') => `steps:\n  - { visit: /, label: go }\nexpect:\n  ${kind}:\n    - { vendor: meta, ${key}: go }`;
  const from = rule(q('from'), [step, earlier, own, later]);
  expect(from.evidence).toEqual([own.hit.id, later.hit.id]);
  expect(from.message).toContain('from go');
  expect(rule(q('after'), [step, earlier, own, later]).evidence).toEqual([later.hit.id]);
  expect(rule(q('from', 'mustNot'), [step, own]).pass).toBe(false);
  expect(rule(q('after', 'mustNot'), [step, own]).pass).toBe(true);
  const missing = rule(q('from'), [own]);
  expect(missing.pass).toBe(false);
  expect(missing.message).toContain('"go"');
});

test('from: judges an unlinked server hit as cannot evaluate', () => {
  const step: Step = { type: 'step', id: newId('step'), runId, index: 0, label: 'go', startedAt: 900, endedAt: 1000 };
  const server = (over: Partial<Hit> = {}) => hit({ vendor: 'meta', t: 1500, ...over }, { captured: 'serverContainer' });
  const q = `steps:\n  - { visit: /, label: go }\nexpect:\n  mustNot:\n    - { vendor: meta, from: go }`;
  const unlinked = rule(q, [step, server()]);
  expect(unlinked).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
  expect(unlinked.message).toContain('Cannot evaluate');
});

test('every vendor in the required-hash set has a label for the message', () => {
  expect(HASH_REQUIRED_VENDORS.size).toBeGreaterThan(0);
  for (const vendor of HASH_REQUIRED_VENDORS) expect(Object.hasOwn(VENDOR_NAMES, vendor), vendor).toBe(true);
});

test('a vendor added to the required-hash set fails a plain address field with no other change', () => {
  const city = hit({ vendor: 'ga4', params: { 'user_data.city': 'nowhere', 'user_data.email_address': hashEmail(identity.email).hex } });
  const ev = () =>
    evaluate([city.hit, city.req], parseScenario('start: /\nexpect:\n  must:\n    - { vendor: ga4, identity.hashesMatch: true }'), { identity })[0]!;
  const before = ev();
  expect(before.message).not.toContain('plain city, not a hash');
  const vendors = HASH_REQUIRED_VENDORS as Set<string>;
  vendors.add('ga4');
  try {
    const after = ev();
    expect(after.pass).toBe(false);
    expect(after.message).toContain('a plain city, not a hash');
    expect(after.message).toContain('Google Analytics 4 takes these hashed.');
    expect(after.message).not.toContain('Meta Conversions API');
  } finally {
    vendors.delete('ga4');
  }
});

test('the plain-required message starts with a capital when meta-capi is the only vendor', () => {
  const capi = hit({ vendor: 'meta-capi', params: { 'user_data.city': 'nowhere', 'user_data.email_address': hashEmail(identity.email).hex } });
  const result = evaluate([capi.hit, capi.req], parseScenario('start: /\nexpect:\n  must:\n    - { identity.hashesMatch: true }'), { identity })[0]!;
  expect(result.message).toContain('not a hash. Meta Conversions API takes these hashed.');
});

test('the plain-required message names each vendor that sent the plain field', () => {
  const email = hashEmail(identity.email).hex;
  const ga4 = hit({ vendor: 'ga4', params: { 'user_data.city': 'nowhere', 'user_data.email_address': email } });
  const capi = hit({ vendor: 'meta-capi', params: { 'user_data.city': 'nowhere', 'user_data.email_address': email } });
  const ev = () =>
    evaluate([ga4.hit, ga4.req, capi.hit, capi.req], parseScenario('start: /\nexpect:\n  must:\n    - { identity.hashesMatch: true }'), { identity })[0]!;
  const vendors = HASH_REQUIRED_VENDORS as Set<string>;
  vendors.add('ga4');
  try {
    const result = ev();
    expect(result.message).toContain('a plain city, not a hash');
    expect(result.message).toContain('Google Analytics 4 and Meta Conversions API take these hashed.');
    expect(result.message).not.toContain('This vendor');
  } finally {
    vendors.delete('ga4');
  }
});

test('identity.hashesMatch', () => {
  const em = hashEmail(identity.email);
  const ph = hashPhone(identity.phone);
  const good = hit({ vendor: 'meta', params: { 'ud[em]': em.hex, 'ud[ph]': ph.hex } });
  const goodB64 = hit({ vendor: 'meta', params: { em: em.base64url } });
  const bad = hit({ vendor: 'meta', params: { 'ud[em]': hashEmail('other@example.com').hex } });
  const q = `expect:\n  must:\n    - { vendor: meta, identity.hashesMatch: true }`;
  const ev = (recs: unknown[]) => evaluate(recs.flatMap((r) => [(r as { hit: Hit }).hit, (r as unknown as { req: Request }).req]) as never, parseScenario(`start: /\n${q}`), { identity })[0]!;
  expect(ev([good, goodB64]).pass).toBe(true);
  const failed = ev([good, bad]);
  expect(failed.pass).toBe(false);
  expect(failed.evidence).toEqual([bad.hit.id]);
  const none = ev([hit({ vendor: 'meta' })]);
  expect(none.message).toBe(
    'Expected >=1 hits matching all conditions, found 0. 1 hit matched vendor, but identity.hashesMatch failed: the hit carried no identity fields (no hashed or plain email, phone, name or address); matching done server side, for example by a conversions API, is not visible to Tagreeve.',
  );
  expect(none.message).not.toContain('found 1 matching hit');
  expect(failed.message).toBe(
    'Expected every hashed identity value to match the run identity. 2 hits matched vendor, but identity.hashesMatch failed: the hashed email values they carried do not match the run identity (1 of 2 hits). Not matching: ud[em]. Matching: phone.',
  );
  const noIdentity = evaluate([good.hit, good.req], parseScenario(`start: /\n${q}`))[0]!;
  expect(noIdentity.message).toBe(
    'Expected every hashed identity value to match the run identity, but it could not be checked. 1 hit matched vendor, but identity.hashesMatch failed: no run identity was given, so the hashes could not be checked.',
  );
  const unhashed = ev([hit({ vendor: 'meta', params: { 'ud[em]': identity.email } })]);
  expect(unhashed.message).toBe(
    'Expected every hashed identity value to match the run identity. 1 hit matched vendor, but identity.hashesMatch failed: it carried an unhashed email.',
  );
  for (const m of [none, failed, noIdentity, unhashed]) expect(m.message).not.toMatch(/found [1-9]/);
  const digitsPhone = hit({ vendor: 'meta', params: {
    'ud[em]': em.hex, 'ud[ph]': hashEmail(identity.phone.replace(/\D/g, '')).hex,
    'ud[fn]': hashEmail(identity.firstName).hex, 'ud[ln]': hashEmail(identity.lastName).hex,
  } });
  expect(ev([digitsPhone]).pass).toBe(true);
  expect(ev([hit({ vendor: 'meta', params: { 'ud[ph]': hashEmail('15550000000').hex } })]).pass).toBe(false);
  const plain = ev([good, hit({ vendor: 'meta', params: { 'ud[em]': identity.email } })]);
  expect(plain.pass).toBe(false);
  expect(plain.message).toContain('unhashed');
  expect(ev([hit({ vendor: 'meta', params: { hashedPhone: identity.phone } })]).message).toContain('unhashed');
  expect(ev([good, hit({ vendor: 'meta', params: { 'ud[em]': em.hex.toUpperCase() } })]).pass).toBe(false);
  expect(ev([good, hit({ vendor: 'meta', params: { 'ud[em]': 'a'.repeat(40) } })]).pass).toBe(false);
  expect(ev([hit({ vendor: 'meta', params: { hashedEmail: em.hex } })]).pass).toBe(true);
});

test('identity.hashesMatch messages name the failing field and the evidence', () => {
  const em = hashEmail(identity.email);
  const q = parseScenario('start: /\nexpect:\n  must:\n    - { vendor: sgtm, identity.hashesMatch: true }');
  const run = (hits: ReturnType<typeof hit>[], ctx: { identity?: typeof identity } = { identity }) =>
    evaluate(hits.flatMap((h) => [h.hit, h.req]), q, ctx)[0]!;
  const wrongName = hit({ vendor: 'sgtm', params: { 'user_data.email_address': em.hex, 'user_data.first_name': hashEmail('Other').hex } });
  const r1 = run([wrongName]);
  expect(r1.message).toContain('the hashed first name values it carried do not match the run identity. Not matching: user_data.first_name. Matching: email.');
  const wrongCity = hit({ vendor: 'sgtm', params: { 'user_data.city': hashEmail('Other').hex, 'user_data.postal_code': hashEmail('00000').hex } });
  const r2 = run([wrongCity, wrongName]);
  expect(r2.message).toContain('the hashed city, postal code and first name values they carried do not match');
  expect(r2.evidence).toEqual([wrongCity.hit.id, wrongName.hit.id]);
  const rawName = hit({ vendor: 'sgtm', params: { 'user_data.first_name': identity.firstName } });
  expect(run([rawName]).message).toContain('it carried an unhashed first name.');
  const none = run([hit({ vendor: 'sgtm' }), hit({ vendor: 'sgtm' })]);
  expect(none.message).toContain('none of the hits carried any identity fields (no hashed or plain email, phone, name or address)');
  const a = hit({ vendor: 'sgtm', params: { 'user_data.email_address': em.hex } });
  const b = hit({ vendor: 'sgtm', params: { 'user_data.email_address': em.hex } });
  expect(run([a, b], {}).evidence).toEqual([a.hit.id, b.hit.id]);
});

test('identity.hashesMatch names a wrong country and the fields that match when phone is empty', () => {
  const q = parseScenario('start: /\nexpect:\n  must:\n    - { vendor: sgtm, identity.hashesMatch: true }');
  const dataTag = hit({ vendor: 'sgtm', params: {
    'user_data.email_address': hashEmail(identity.email).hex,
    'user_data.phone_number': '',
    'user_data.first_name': hashEmail(identity.firstName).hex,
    'user_data.last_name': hashEmail(identity.lastName).hex,
    'user_data.country': hashEmail('zz').hex,
  } });
  const r = evaluate([dataTag.hit, dataTag.req], q, { identity })[0]!;
  expect(r.pass).toBe(false);
  expect(r.message).toContain(
    'the hashed country values it carried do not match the run identity. Not matching: user_data.country. Matching: email, first name and last name.',
  );
  expect(r.message).not.toMatch(/phone/);
});

test('identity.hashesMatch with a count that allows zero hits', () => {
  for (const count of ['0', "'<=3'", "'<2'"]) {
    const q = `expect:\n  must:\n    - { vendor: meta, count: ${count}, identity.hashesMatch: true }`;
    const r = evaluate([], parseScenario(`start: /\n${q}`), { identity })[0]!;
    expect(r.pass).toBe(true);
    expect(r.message).not.toContain('identity.hashesMatch failed');
  }
});

test('identity.hashesMatch with a count that allows zero and hits without hashes', () => {
  for (const count of ["'<=3'", "'>=0'"]) {
    const q = `expect:\n  must:\n    - { vendor: meta, count: ${count}, identity.hashesMatch: true }`;
    const hits = [hit({ vendor: 'meta' }), hit({ vendor: 'meta' })];
    const r = evaluate(hits.flatMap((h) => [h.hit, h.req]), parseScenario(`start: /\n${q}`), { identity })[0]!;
    expect(r.pass).toBe(false);
    expect(r.message).toContain('2 hits matched vendor, but identity.hashesMatch failed');
    expect(r.message).not.toContain('found 0');
    expect(r.message).not.toContain('matching all conditions');
  }
});

test('built-in unknownDestination fails with evidence unless allowed', () => {
  const flag: Flag = { type: 'flag', id: newId('flag'), runId, kind: 'unknownDestination', recordIds: ['req_X'], detail: 'GET http://127.0.0.1:9100/x' };
  const failing = evaluate([flag], parseScenario('start: /'));
  const check = failing.find((r) => r.expectation === 'builtin: unknownDestination')!;
  expect(check.pass).toBe(false);
  expect(check.evidence).toEqual([flag.id, 'req_X']);
  expect(check.message).toContain('127.0.0.1 x1');
  const allowed = evaluate([flag], parseScenario('start: /\noptions: { allowUnknownDestination: true }'));
  expect(allowed.find((r) => r.expectation === 'builtin: unknownDestination')!.pass).toBe(true);
  expect(evaluate([], parseScenario('start: /'), { identity }).every((r) => r.pass)).toBe(true);
});

test('allowUnknownDestination as a host list passes only those hosts', () => {
  const mk = (url: string): Flag => ({ type: 'flag', id: newId('flag'), runId, kind: 'unknownDestination', recordIds: [], detail: `GET ${url}` });
  const flags = [mk('https://i.guim.co.uk/a?x=1'), mk('https://img.shopifycdn.com/b?x=1'), mk('https://tracker.example.net/c?x=1')];
  const check = (opts: string) =>
    evaluate(flags, parseScenario(`start: /\noptions: { allowUnknownDestination: ${opts} }`)).find((r) => r.expectation === 'builtin: unknownDestination')!;
  const partial = check("['i.guim.co.uk', '*.shopifycdn.com']");
  expect(partial.pass).toBe(false);
  expect(partial.message).toContain('tracker.example.net x1');
  expect(partial.message).not.toContain('guim');
  expect(check("['i.guim.co.uk', '*.shopifycdn.com', 'tracker.example.net']").pass).toBe(true);
  expect(check("['shopifycdn.com']").pass).toBe(false);
});

test('built-in sandbox page URL check', () => {
  const bad = hit({ page: SANDBOX });
  const results = run('start: /', [bad]);
  const check = results.find((r) => r.expectation === 'builtin: sandboxPageUrl')!;
  expect(check.pass).toBe(false);
  expect(check.evidence).toEqual([bad.hit.id]);
});

test('the sandboxPageUrl message names the page by host and path only', () => {
  const bad = hit({ page: `${SANDBOX}?email=pw-test%40example.test&sig=1#frag` });
  const message = run('start: /', [bad]).find((r) => r.expectation === 'builtin: sandboxPageUrl')!.message;
  expect(message).not.toMatch(/pw-test|email|sig|frag|\?/);
  expect(message).toContain(new URL(SANDBOX).host + new URL(SANDBOX).pathname);
});

test('the sandboxPageUrl message masks a relative page segment that holds a space', () => {
  const bad = hit({ page: '/web-pixels@abc/sandbox/modern/pw fake name/x' });
  const message = run('start: /', [bad]).find((r) => r.expectation === 'builtin: sandboxPageUrl')!.message;
  expect(message).not.toContain('pw fake name');
  expect(message).toContain('(other)');
});

test('a sentBy: browser rule next to an unlinked server hit passes with no note', () => {
  const server = hit({ vendor: 'meta', t: 1500 }, { captured: 'serverContainer' });
  const q = (sentBy: string) => `steps:\n  - { visit: /, label: go }\nexpect:\n  mustNot:\n    - { vendor: meta, sentBy: ${sentBy}, from: go }`;
  const step: Step = { type: 'step', id: newId('step'), runId, index: 0, label: 'go', startedAt: 900, endedAt: 1000 };
  const browser = rule(q('browser'), [step, server]);
  expect(browser.pass).toBe(true);
  expect(browser.note).toBeUndefined();
  expect(browser.severity).toBeUndefined();
  expect(rule(q('server'), [step, server])).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
});

test('built-in possibleRealData comes from flags', () => {
  const flag: Flag = { type: 'flag', id: newId('flag'), runId, kind: 'possibleRealData', recordIds: ['req_Y'], detail: 'email in postData' };
  const check = evaluate([flag], parseScenario('start: /')).find((r) => r.expectation === 'builtin: possibleRealData')!;
  expect(check.pass).toBe(false);
  expect(check.evidence).toContain('req_Y');
});

test('possibleRealData scans requests when only the identity is given', () => {
  const foreign = Buffer.from('{"em":"someone.else@example.com"}').toString('base64');
  const bad = hit({}, { postData: foreign, stepId: 'stp_X' as Request['stepId'] });
  const clean = hit({}, { postData: Buffer.from(identity.email).toString('base64') });
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  const check = find(evaluate([bad.hit, bad.req, clean.hit, clean.req], parseScenario('start: /'), { identity }));
  expect(check.pass).toBe(false);
  expect(check.evidence).toEqual([bad.req.id, bad.hit.id, 'stp_X']);
  expect(find(evaluate([clean.hit, clean.req], parseScenario('start: /'), { identity })).pass).toBe(true);
});

test('possibleRealData ignores random hashes in decoded hit params but not identity keys', () => {
  const h = createHash('sha256').update('random-controller').digest('hex');
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  const run = (params: Record<string, string>) => {
    const { hit: h1, req } = hit({ params });
    return find(evaluate([h1, req], parseScenario('start: /'), { identity })).pass;
  };
  expect(run({ user_id: h, client_id_hash: h, external_id: h })).toBe(true);
  expect(run({ external_id: h })).toBe(false);
  expect(run({ hmac: h })).toBe(true);
  expect(run({ em: h })).toBe(false);
  expect(run({ 'ud[em]': h })).toBe(false);
});

test('possibleRealData ignores random hashes under exempt keys in raw Meta and GA4 requests', () => {
  const h = createHash('sha256').update('random-client').digest('hex');
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  const passes = (req: Request) => {
    const hits = decodeRequest(req);
    expect(hits.length).toBeGreaterThan(0);
    return find(evaluate([req, ...hits], parseScenario('start: /'), { identity })).pass;
  };
  const meta = new URLSearchParams({ id: '100000000000001', ev: 'PageView', 'ud[external_id]': h, 'cd[user_id]': h });
  expect(passes(request({ url: `https://www.facebook.com/tr/?${meta}` }))).toBe(true);
  const boundary = '----pw';
  const multipart = `--${boundary}\r\nContent-Disposition: form-data; name="id"\r\n\r\n100000000000001\r\n--${boundary}\r\nContent-Disposition: form-data; name="ev"\r\n\r\nPageView\r\n--${boundary}\r\nContent-Disposition: form-data; name="ud[external_id]"\r\n\r\n${h}\r\n--${boundary}\r\nContent-Disposition: form-data; name="ud[uid]"\r\n\r\n${h}\r\n--${boundary}--\r\n`;
  expect(
    passes(request({ method: 'POST', url: 'https://www.facebook.com/tr/', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, postData: multipart, resourceType: 'ping' })),
  ).toBe(true);
  const ga4 = new URLSearchParams({ v: '2', tid: 'G-PWTEST0001', cid: '1.2', en: 'purchase', uid: h, 'ep.external_id': h });
  expect(passes(request({ url: `https://www.google-analytics.com/g/collect?${ga4}` }))).toBe(true);
});

test('possibleRealData skips a hash repeated under ID keys but not a hashed non-identity email under external_id', () => {
  const client = createHash('sha256').update('fixture-client-id').digest('hex');
  const email = createHash('sha256').update('someone.else@example.com').digest('hex');
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  const check = (params: Record<string, string>[]) => {
    const parts = params.map((p) => hit({ params: p }));
    return find(evaluate(parts.flatMap((x) => [x.hit, x.req]), parseScenario('start: /'), { identity }));
  };
  const ids = (h: string) => ({ clientIdHash: h, external_id: h, uid: h, user_id: h, id: h, uuid: h });
  expect(check([ids(client), ids(client)]).pass).toBe(true);
  const leak = check([ids(client), { external_id: email }]);
  expect(leak.pass).toBe(false);
  expect(leak.message).toContain('not from the run identity');
  expect(check([ids(client), { external_id: email, em: email }]).pass).toBe(false);
});

test('possibleRealData ignores hashes in script load URLs', () => {
  const url = `https://connect.facebook.net/signals/config/100000000000001?hme=${'ab'.repeat(32)}&em=${'cd'.repeat(32)}`;
  const script = hit({}, { url, resourceType: 'script' });
  const pixel = hit({}, { url, resourceType: 'image' });
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  expect(find(evaluate([script.req], parseScenario('start: /'), { identity })).pass).toBe(true);
  expect(find(evaluate([pixel.req], parseScenario('start: /'), { identity })).pass).toBe(false);
  expect(findForeignData([pixel.req], [], identity).flatMap((f) => f.places)).toEqual(['em']);
});

test('possibleRealData ignores hashes in asset paths but scans their queries', () => {
  const sha = 'ef'.repeat(32);
  const asset = hit({}, { url: `https://cdn.example.com/assets/${sha}.png`, resourceType: 'image' });
  const tracked = hit({}, { url: `https://cdn.example.com/p.gif?em=${sha}`, resourceType: 'image' });
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  expect(find(evaluate([asset.req], parseScenario('start: /'), { identity })).pass).toBe(true);
  expect(find(evaluate([tracked.req], parseScenario('start: /'), { identity })).pass).toBe(false);
});

const foreignDetail = (over: Partial<Request>): string => {
  const found = findForeignData([request({ stepId: 'stp_1', resourceType: 'fetch', ...over })], [], identity);
  expect(found).toHaveLength(1);
  return found[0]!.detail;
};

test('possibleRealData names the request host and the query parameter, and prints no value, URL or path', () => {
  const sha = hashEmail('pw-other.user@example.test').hex;
  const detail = foreignDetail({ url: `https://px.tracker.example.com/c/p?ev=view&hx=${sha}` });
  expect(detail).toBe('request ' + detail.split(' ')[1] + ' in step stp_1 carries 1 hash value(s) that are not from the run identity, in hx at px.tracker.example.com');
  for (const text of [sha, 'https://', '?', '/c/']) expect(detail).not.toContain(text);
});

test('possibleRealData prints a query parameter name that is a value, and a host label that is a value, as (other)', () => {
  const sha = hashEmail('pw-other.user@example.test').hex;
  const named = foreignDetail({ url: `https://px.tracker.example.com/p?pw-other.user@example.test=${sha}` });
  expect(named).toMatch(/, in \(other\) at px\.tracker\.example\.com$/);
  expect(named).not.toContain('pw-other');
  const label = foreignDetail({ url: `https://12345678.tracker.example.com/p?hx=${sha}` });
  expect(label).toMatch(/, in hx at \(other\)\.tracker\.example\.com$/);
  const phone = foreignDetail({ url: `https://1.555.123.4567.example.com/p?hx=${sha}` });
  expect(phone).toMatch(/ at \(other\)\.example\.com$/);
  expect(phone).not.toContain('555');
  const folded = foreignDetail({ url: `https://555-123-4567.555-987-6543.example/p?hx=${sha}` });
  expect(folded.endsWith(' at (other).(other).example')).toBe(true);
  const mixed = foreignDetail({ url: `https://pw-other.user.555-987-6543.example/p?hx=${sha}` });
  expect(mixed.endsWith('.(other).example')).toBe(true);
  for (const d of [folded, mixed]) expect(d).not.toContain('555-987');
});

test('possibleRealData prints a host as (other) when a phone split on dots runs into its last two labels', () => {
  for (const host of ['555.123.4567.example', 'px.555.123.4567.example']) {
    const detail = foreignDetail({ url: `https://${host}/p` });
    expect(detail.endsWith(' at (other)')).toBe(true);
    expect(detail).not.toContain('4567');
  }
  const sha = hashEmail('pw-other.user@example.test').hex;
  expect(foreignDetail({ url: `https://127.0.0.1:4173/p?hx=${sha}` }).endsWith(' at 127.0.0.1')).toBe(true);
});

// The detail also holds the request ID, a random ULID that can hold any digit run.
const printedHost = (detail: string): string => detail.slice(detail.lastIndexOf(' at ') + 4);

test('possibleRealData masks a phone split on dots behind a letter and a hyphen, and leaves hyphenated hosts with no phone alone', () => {
  const sha = hashEmail('pw-other.user@example.test').hex;
  for (const host of ['a-555.123.4567.example', 'px.a-555.123.4567.example']) {
    const detail = foreignDetail({ url: `https://${host}/p?hx=${sha}` });
    expect(detail.endsWith(' at (other)')).toBe(true);
    for (const digits of ['555', '123', '4567']) expect(printedHost(detail)).not.toContain(digits);
  }
  const com = foreignDetail({ url: `https://a-555.123.4567.example.com/p?hx=${sha}` });
  expect(com.endsWith(' at (other).example.com')).toBe(true);
  for (const digits of ['555', '123', '4567']) expect(printedHost(com)).not.toContain(digits);
  for (const host of ['region-1.cdn.example', 'px-2.example']) expect(foreignDetail({ url: `https://${host}/p?hx=${sha}` }).endsWith(` at ${host}`)).toBe(true);
  for (const host of ['555.123.4567.example2.com', 'a-555.123.4567.example2.com']) {
    const detail = foreignDetail({ url: `https://${host}/p?hx=${sha}` });
    expect(printedHost(detail)).toBe('(other).example2.com');
  }
});

test('possibleRealData prints no digit of a phone split on dots behind a value label and a hyphen', () => {
  const sha = hashEmail('pw-other.user@example.test').hex;
  const detailFor = (host: string) => foreignDetail({ url: `https://${host}/p?hx=${sha}` });
  const hex = 'ab12'.repeat(8);
  for (const host of ['123456-555.123.4567.example', 'px.123456-555.123.4567.example', `${hex}-555.123.4567.example`]) {
    for (const digits of ['555', '123', '4567']) expect(printedHost(detailFor(host))).not.toContain(digits);
  }
  for (const host of ['ip-10-0-0-1.ec2.example', 's3-eu-west-1.example.com', `${hex}-px.cdn.example`]) expect(printedHost(detailFor(host))).toBe(host);
});

test('possibleRealData still counts a query email and a longer foreign email in a plain-text body as two values', () => {
  const detail = foreignDetail({ method: 'POST', url: 'https://t.example.com/p?e=ann@shop.example', headers: { 'content-type': 'text/plain' }, postData: 'joann@shop.example' });
  expect(detail).toContain('carries 2 email value(s)');
  expect(detail).toContain('the body');
});

test('possibleRealData names the host for a body field and a path segment, and every place of a spread match', () => {
  const sha = hashEmail('pw-other.user@example.test').hex;
  const other = hashEmail('pw-third.user@example.test').hex;
  const host = 'https://px.tracker.example.com';
  expect(foreignDetail({ method: 'POST', url: `${host}/c/p`, postData: JSON.stringify({ ev: 'view', hx: sha }) })).toMatch(/, in hx at px\.tracker\.example\.com$/);
  expect(foreignDetail({ method: 'POST', url: `${host}/c/p`, postData: `ev=view&hx=${sha}` })).toMatch(/, in hx at px\.tracker\.example\.com$/);
  expect(foreignDetail({ url: `${host}/c/${sha}/p` })).toMatch(/, in the URL at px\.tracker\.example\.com$/);
  const spread = foreignDetail({ method: 'POST', url: `${host}/c/p?hx=${sha}`, postData: `hy=${other}` });
  expect(spread).toMatch(/carries 2 hash value\(s\).*, in hx, hy at px\.tracker\.example\.com$/);
});

const realDataPasses = (req: Request) =>
  evaluate([req], parseScenario('start: /'), { identity }).find((r) => r.expectation === 'builtin: possibleRealData')!.pass;

test('possibleRealData skips id and sha256Hash on GraphQL persisted-query requests', () => {
  const sha = 'a1'.repeat(32);
  const ext = JSON.stringify({ persistedQuery: { version: 1, sha256Hash: sha } });
  const base = 'https://shop.example.com/graphql/persisted';
  expect(realDataPasses(request({ method: 'POST', url: base, resourceType: 'fetch', postData: JSON.stringify({ id: sha, variables: {} }) }))).toBe(true);
  expect(realDataPasses(request({ url: `${base}?id=${sha}&variables=%7B%7D`, resourceType: 'fetch' }))).toBe(true);
  expect(realDataPasses(request({ url: `https://shop.example.com/api/graphql?extensions=${encodeURIComponent(ext)}`, resourceType: 'fetch' }))).toBe(true);
  expect(realDataPasses(request({ method: 'POST', url: 'https://shop.example.com/api/graphql', resourceType: 'fetch', postData: JSON.stringify({ extensions: JSON.parse(ext) }) }))).toBe(true);
});

test('possibleRealData still flags other hashes and other paths for the persisted-query ids', () => {
  const sha = 'a1'.repeat(32);
  const email = createHash('sha256').update('someone.else@example.com').digest('hex');
  const base = 'https://shop.example.com/graphql/persisted';
  expect(realDataPasses(request({ method: 'POST', url: base, resourceType: 'fetch', postData: JSON.stringify({ id: sha, variables: { em: email } }) }))).toBe(false);
  expect(realDataPasses(request({ url: `${base}?id=${sha}&em=${email}`, resourceType: 'fetch' }))).toBe(false);
  expect(realDataPasses(request({ url: `https://px.tracker.example/collect?id=${sha}`, resourceType: 'ping' }))).toBe(false);
  expect(realDataPasses(request({ method: 'POST', url: 'https://px.tracker.example/graphql-like', resourceType: 'ping', postData: JSON.stringify({ id: sha }) }))).toBe(false);
});

test('possibleRealData skips a digest inside a file name but not a bare digest segment', () => {
  const sha = 'b2'.repeat(32);
  expect(realDataPasses(request({ url: `https://shop.example.com/assets/app-${sha}.js`, resourceType: 'fetch' }))).toBe(true);
  expect(realDataPasses(request({ url: `https://shop.example.com/cdn/countryschemas.en-${sha}.json`, resourceType: 'fetch' }))).toBe(true);
  expect(realDataPasses(request({ url: `https://px.tracker.example/p/${sha}`, resourceType: 'ping' }))).toBe(false);
  expect(realDataPasses(request({ url: `https://px.tracker.example/p/${sha}.json`, resourceType: 'fetch' }))).toBe(false);
  expect(realDataPasses(request({ url: `https://shop.example.com/assets/app-${sha}.js?em=${sha}`, resourceType: 'fetch' }))).toBe(false);
});

describe('a build hash in the folder name of a script, stylesheet or font load', () => {
  const SHA = createHash('sha256').update('pw-folder-build').digest('hex');
  const OTHER = hashEmail('other.person@example.com').hex;
  const folder = (hex: string, tail = '') => `https://cdn.shop.example/extensions/01a29720-a400-75e9-a032-476b8dacbf5c/test-app-426-${hex}/assets/loader.js${tail}`;
  const places = (r: Request) => findForeignData([r], [], identity).flatMap((f) => f.places);

  test('is not counted in a script, stylesheet or font load, in either letter case', () => {
    for (const hex of [SHA, SHA.toUpperCase()]) {
      expect(hex).toMatch(/^[0-9a-f]{64}$/i);
      for (const resourceType of ['script', 'stylesheet', 'font'] as const) {
        expect(realDataPasses(request({ url: folder(hex), resourceType })), `${resourceType} ${hex.slice(0, 4)}`).toBe(true);
      }
    }
    expect(realDataPasses(request({ url: 'https://cdn.shop.example/extensions/01a29720-a400-75e9-a032-476b8dacbf5c/test-app-425/assets/loader.js', resourceType: 'script' }))).toBe(true);
  });

  test('is still found in a query, on other request types, as a bare folder and as key=<hex>/', () => {
    const cases: [string, Request, string[]][] = [
      ['query', request({ url: folder(SHA, `?uid=${OTHER}`), resourceType: 'script' }), ['uid']],
      ...(['fetch', 'xhr', 'image', 'ping', 'media'] as const).map((t): [string, Request, string[]] => [t, request({ url: folder(SHA), resourceType: t }), ['the URL']]),
      ['bare folder', request({ url: `https://cdn.shop.example/extensions/${SHA}/assets/loader.js`, resourceType: 'script' }), ['the URL']],
      ['key folder', request({ url: `https://cdn.shop.example/extensions/em=${SHA}/assets/loader.js`, resourceType: 'script' }), ['the URL']],
    ];
    for (const [label, r, expected] of cases) {
      expect(r.url, label).toMatch(/[0-9a-f]{64}/);
      expect(places(r), label).toEqual(expected);
    }
  });

  test('a 65-character hex run is not matched by the rule and is not reported, as before', () => {
    const r = request({ url: folder(`${SHA}0`), resourceType: 'script' });
    expect(r.url).toContain(`${SHA}0/`);
    expect(places(r)).toEqual([]);
    expect(places({ ...r, resourceType: 'fetch' })).toEqual([]);
  });

  test('a digest followed by more characters in its folder is still found', () => {
    const r = request({ url: folder(`${SHA}z`), resourceType: 'script' });
    expect(r.url).toContain(`${SHA}z/`);
    expect(places(r)).toEqual(['the URL']);
  });

  test('the mask cannot join a package version into an email-shaped finding', () => {
    const digit = Array.from({ length: 4096 }, (_, i) => createHash('sha256').update(`pw-digit-${i}`).digest('hex')).find((h) => /^[0-9]/.test(h))!;
    const url = `https://cdn.shop.example/pkg@1.2.3.${digit}/loader.js`;
    expect(digit).toMatch(/^[0-9][0-9a-f]{63}$/);
    expect(places(request({ url, resourceType: 'fetch' }))).toEqual(['the URL']);
    expect(places(request({ url, resourceType: 'script' }))).toEqual([]);
  });

  test('a vendor hit keeps its folder scanned', () => {
    const ads = hit({ vendor: 'google-ads', event: 'conversion' }, { url: folder(SHA), resourceType: 'script' });
    expect(findForeignData([ads.req], [ads.hit], identity).flatMap((f) => f.places)).toContain('the URL');
  });

  test('does not change which digests are stable: the folder value sent twice as uid is found twice', () => {
    const sent = (id: `req_${string}`) => request({ id, url: `https://shop.example.com/api/track?uid=${SHA}`, resourceType: 'fetch' });
    const load = request({ id: 'req_load', url: folder(SHA), resourceType: 'script' });
    const found = findForeignData([load, sent('req_a'), sent('req_b')], [], identity);
    expect(found.flatMap((f) => f.places)).toEqual(['uid', 'uid']);
  });

  test('replaces in place, so a ".." name cannot remove the folder before it', () => {
    const r = request({ url: `https://cdn.shop.example/extensions/01a29720-a400-75e9-a032-476b8dacbf5c/${SHA}/..${SHA}/assets/loader.js`, resourceType: 'script' });
    expect(r.url.match(/[0-9a-f]{64}/g)).toHaveLength(2);
    expect(places(r)).toEqual(['the URL']);
  });

  test('does not match across a segment boundary', () => {
    const r = request({ url: `https://cdn.shop.example/extensions/test-app-426-${SHA}/${SHA}/assets/loader.js`, resourceType: 'script' });
    expect(places(r)).toEqual(['the URL']);
  });
});

test('possibleRealData still finds emails, base64 payloads and phones in pixel paths', () => {
  const payload = Buffer.from('{"em":"someone.else@example.com"}').toString('base64url');
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  for (const url of [
    'https://px.tracker.example/u/someone.else@example.com/p.gif',
    `https://px.tracker.example/c/${payload}/p.gif`,
    'https://px.tracker.example/t/+15550199999/p.gif',
  ]) {
    const pixel = hit({}, { url, resourceType: 'image' });
    expect(find(evaluate([pixel.req], parseScenario('start: /'), { identity })).pass, url).toBe(false);
  }
});

test('possibleRealData still scans script-type conversion hits', () => {
  const sha = 'cd'.repeat(32);
  const ads = hit({ vendor: 'google-ads', event: 'conversion' }, { url: `https://www.googleadservices.com/pagead/conversion/AW-000000001/?em=${sha}`, resourceType: 'script' });
  const check = evaluate([ads.hit, ads.req], parseScenario('start: /'), { identity }).find((r) => r.expectation === 'builtin: possibleRealData')!;
  expect(check.pass).toBe(false);
});

test('possibleRealData cannot be evaluated without identity or flags', () => {
  const check = evaluate([], parseScenario('start: /')).find((r) => r.expectation === 'builtin: possibleRealData')!;
  expect(check.pass).toBe(false);
  expect(check.message).toContain('Cannot check');
});

test('results carry the run id and ids with a prefix', () => {
  const [r] = run('start: /\nexpect:\n  must:\n    - { vendor: ga4 }', [hit()]);
  expect(r!.runId).toBe(runId);
  expect(r!.id.startsWith('rsl_')).toBe(true);
  expect(r!.expectation).toContain('vendor');
});

const partialGranted = { analytics: 'granted', ads: 'granted', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} } as const;
const partialDenied = { analytics: 'denied', ads: 'denied', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} } as const;
const mixed = { analytics: 'granted', ads: 'denied', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} } as const;

test('epoch(granted) matches hits and epochs that leave some fields unknown', () => {
  const y = 'expect:\n  must:\n    - { in: epoch(granted) }';
  expect(rule(y, [hit({ consent: partialGranted })]).pass).toBe(true);
  expect(rule(y, [hit({ vendor: 'meta', t: 10 }), epoch(0, null, partialGranted)]).pass).toBe(true);
  expect(rule(y, [hit({ consent: mixed })]).pass).toBe(false);
  expect(rule(y, [hit({ consent: allUnknown })]).pass).toBe(false);
});

test('epoch(denied) matches hits and epochs that leave some fields unknown', () => {
  const y = 'expect:\n  must:\n    - { in: epoch(denied) }';
  expect(rule(y, [hit({ consent: partialDenied })]).pass).toBe(true);
  expect(rule(y, [hit({ vendor: 'meta', t: 10 }), epoch(0, null, partialDenied)]).pass).toBe(true);
  expect(rule(y, [hit({ consent: mixed })]).pass).toBe(false);
});

test('the identity is read from the Run record', () => {
  const runRecord = {
    type: 'run', id: runId, scenario: 's', site: 'http://localhost:3000', startedAt: 0, pingwrightVersion: '0.0.0',
    browser: { name: 'chromium', version: '0' }, networkMode: 'stub', gtmOverride: null, containerVersions: {},
    identity: { ...identity },
  };
  const good = hit({ vendor: 'meta', params: { hashedEmail: hashEmail(identity.email).hex } });
  const q = parseScenario('start: /\nexpect:\n  must:\n    - { vendor: meta, identity.hashesMatch: true }');
  expect(evaluate([runRecord, good.hit, good.req] as never, q)[0]!.pass).toBe(true);
  const foreign = hit({}, { postData: Buffer.from('{"em":"someone.else@example.com"}').toString('base64') });
  const rs = evaluate([runRecord, foreign.hit, foreign.req] as never, parseScenario('start: /'));
  expect(rs.find((r) => r.expectation === 'builtin: possibleRealData')!.pass).toBe(false);
});

test('placeHitsInEpochs skips Google hits and puts a hit in the grace window in the new epoch', () => {
  const epoch = (startT: number): EvalEpoch => ({ type: 'consentEpoch', id: newId('consentEpoch'), runId, startT, endT: null, source: 'test', label: 'undecided', state: allUnknown });
  const epochs = [epoch(0), epoch(1000)];
  const late = { vendor: 'meta', t: 960 } as Hit;
  const early = { vendor: 'meta', t: 900 } as Hit;
  const placed = placeHitsInEpochs([late, early, { vendor: 'ga4', t: 2000 } as Hit], epochs, 50);
  expect(placed.size).toBe(2);
  expect(placed.get(late)).toBe(epochs[1]);
  expect(placed.get(early)).toBe(epochs[0]);
});

test('epoch(denied) judges a non-Google hit by the label when a reject is followed by a mixed Consent Mode update', () => {
  const mixed: ConsentState = { ...denied, analytics: 'granted' };
  const recs = [epoch(0, 1000, 'undecided'), epoch(1000, null, mixed, 'denied')];
  const y = 'expect:\n  mustNot:\n    - { vendor: meta, in: epoch(denied) }';
  expect(rule(y, [hit({ vendor: 'meta', t: 2000 }), ...recs]).pass).toBe(false);
});

test('consent field filters use the state recorded for an undecided epoch', () => {
  const undecidedDenied: EvalEpoch = { ...epoch(0, null, 'undecided'), state: denied };
  const q = `expect:\n  must:\n    - { vendor: meta, consent.analytics: denied }`;
  expect(rule(q, [hit({ vendor: 'meta', t: 500 }), undecidedDenied]).pass).toBe(true);
});

test('a hit before a decided first epoch belongs to no epoch', () => {
  const decided = epoch(1000, null, granted);
  const early = hit({ vendor: 'meta', t: 500 });
  expect(rule('expect:\n  mustNot:\n    - { vendor: meta, in: epoch(granted) }', [early, decided]).pass).toBe(true);
  expect(rule('expect:\n  must:\n    - { vendor: meta, before: consent }', [early, decided]).pass).toBe(true);
  expect(epochForHit([decided], 500)).toBeUndefined();
  expect(epochForHit([epoch(1000, null, 'undecided')], 500)?.label).toBe('undecided');
});

test('a Google hit with gcs but no gcd leaves the other fields unknown', () => {
  const gcsOnly = hit({ consent: { ...allUnknown, analytics: 'granted', ads: 'granted' }, t: 2000 });
  const q = (field: string) => `expect:\n  must:\n    - { vendor: ga4, consent.${field}: granted }`;
  expect(rule(q('analytics'), [gcsOnly, ...UNDECIDED_THEN_ACCEPT]).pass).toBe(true);
  expect(rule(q('adUserData'), [gcsOnly, ...UNDECIDED_THEN_ACCEPT]).pass).toBe(false);
  const bare = hit({ t: 2000 });
  expect(rule(q('adUserData'), [bare, ...UNDECIDED_THEN_ACCEPT]).pass).toBe(true);
});

test('grace window does not move a hit before a withdraw into the denied epoch', () => {
  const epochs = [epoch(0, 1000, 'undecided'), epoch(1000, 5000, granted), epoch(5000, null, denied, 'withdrawn')];
  const beforeWithdraw = hit({ vendor: 'meta', t: 4980 });
  const afterWithdraw = hit({ vendor: 'meta', t: 5010 });
  const q = 'expect:\n  mustNot:\n    - { vendor: meta, in: epoch(denied) }';
  expect(rule(q, [beforeWithdraw, ...epochs]).pass).toBe(true);
  const r = rule(q, [afterWithdraw, ...epochs]);
  expect(r.pass).toBe(false);
  expect(r.evidence).toEqual([afterWithdraw.hit.id]);
});

test('grace window does not move a hit before a partial withdraw into the new epoch', () => {
  const adsDenied: ConsentState = { ...granted, ads: 'denied' };
  const epochs = [epoch(0, 1000, 'undecided'), epoch(1000, 5000, granted), epoch(5000, null, adsDenied, 'withdrawn')];
  const beforeWithdraw = hit({ vendor: 'meta', t: 4980 });
  const q = 'expect:\n  mustNot:\n    - { vendor: meta, in: epoch(label=withdrawn) }';
  expect(rule(q, [beforeWithdraw, ...epochs]).pass).toBe(true);
  expect(rule(q, [hit({ vendor: 'meta', t: 5010 }), ...epochs]).pass).toBe(false);
});

test('a first reject keeps the grace window', () => {
  const epochs = [epoch(0, 1000, 'undecided'), epoch(1000, null, denied)];
  expect(epochForHit(epochs, 980)?.label).toBe('denied');
});

test('a first reject after a granted default does not get the grace window', () => {
  const epochs = [epoch(0, 1000, granted, 'undecided'), epoch(1000, null, denied)];
  expect(epochForHit(epochs, 980)?.label).toBe('undecided');
  expect(epochForHit(epochs, 1000)?.label).toBe('denied');
  const q = 'expect:\n  mustNot:\n    - { vendor: meta, in: epoch(denied) }';
  expect(rule(q, [hit({ vendor: 'meta', t: 980 }), ...epochs]).pass).toBe(true);
});

test('in: epoch(label=withdrawn) matches a withdrawn epoch and epoch(denied) still matches it by state', () => {
  const epochs = [epoch(0, 1000, 'undecided'), epoch(1000, 2000, granted), epoch(2000, null, denied, 'withdrawn')];
  const after = hit({ vendor: 'meta', t: 2500 });
  const byLabel = rule('expect:\n  mustNot:\n    - { vendor: meta, in: epoch(label=withdrawn) }', [after, ...epochs]);
  expect(byLabel.pass).toBe(false);
  expect(byLabel.evidence).toEqual([after.hit.id]);
  expect(rule('expect:\n  mustNot:\n    - { vendor: meta, in: epoch(denied) }', [after, ...epochs]).pass).toBe(false);
  expect(rule('expect:\n  must:\n    - { vendor: ga4, in: epoch(label=withdrawn) }', [hit({ t: 2500 }), ...epochs]).pass).toBe(true);
});

test('a banner reject that leaves two signals granted is epoch(denied) as a withdrawal too', () => {
  const partial: ConsentState = { analytics: 'denied', ads: 'denied', adUserData: 'granted', adPersonalization: 'granted' };
  const epochs = [epoch(0, 1000, 'undecided'), epoch(1000, 3000, granted), { ...epoch(3000, null, partial, 'withdrawn'), outcome: 'denied' as const }];
  const after = hit({ vendor: 'meta', t: 4000 });
  expect(rule('expect:\n  mustNot:\n    - { vendor: meta, in: epoch(denied) }', [after, ...epochs]).pass).toBe(false);
  expect(rule('expect:\n  mustNot:\n    - { vendor: meta, in: epoch(label=withdrawn) }', [after, ...epochs]).pass).toBe(false);
});

test('in: epoch(label=withdrawn) matches nothing in a reject-only run', () => {
  const epochs = [epoch(0, 1000, 'undecided'), epoch(1000, null, denied)];
  const after = hit({ vendor: 'meta', t: 2500 });
  expect(rule('expect:\n  mustNot:\n    - { vendor: meta, in: epoch(label=withdrawn) }', [after, ...epochs]).pass).toBe(true);
  expect(rule('expect:\n  mustNot:\n    - { vendor: meta, in: epoch(denied) }', [after, ...epochs]).pass).toBe(false);
});

test('before: consent with a consent filter that cannot match says so', () => {
  const recs = [hit({ vendor: 'meta', t: 10 }), epoch(0, null, 'undecided')];
  const r = rule('expect:\n  mustNot:\n    - { vendor: meta, consent.analytics: granted, before: consent }', recs);
  expect(r.pass).toBe(true);
  expect(r.message).toContain('This rule cannot match');
  const ok = rule('expect:\n  mustNot:\n    - { vendor: meta, before: consent }', recs);
  expect(ok.message).not.toContain('cannot match');
  const google = rule('expect:\n  mustNot:\n    - { vendor: ga4, consent.analytics: granted, before: consent }', recs);
  expect(google.message).not.toContain('cannot match');
});

test('a phone hash in an email field does not match', () => {
  const ph = hashPhone(identity.phone);
  const q = parseScenario('start: /\nexpect:\n  must:\n    - { vendor: meta, identity.hashesMatch: true }');
  const swapped = hit({ vendor: 'meta', params: { em: ph.hex } });
  expect(evaluate([swapped.hit, swapped.req] as never, q, { identity })[0]!.pass).toBe(false);
});

test('ids.hashes.* reads hashed ids and whether they match the identity', () => {
  const h = hit({ ids: { hashes: { em: { present: true, matchesIdentity: true }, ph: { present: true, matchesIdentity: false } } } });
  const recs = [h];
  expect(rule(`expect:\n  must:\n    - { ids.hashes.em: present }`, recs).pass).toBe(true);
  expect(rule(`expect:\n  must:\n    - { ids.hashes.em.matchesIdentity: true }`, recs).pass).toBe(true);
  expect(rule(`expect:\n  must:\n    - { ids.hashes.ph.matchesIdentity: true }`, recs).pass).toBe(false);
  expect(rule(`expect:\n  must:\n    - { ids.hashes.ph.matchesIdentity: false }`, recs).pass).toBe(true);
  expect(rule(`expect:\n  must:\n    - { ids.hashes.fn: absent }`, recs).pass).toBe(true);
  expect(rule(`expect:\n  mustNot:\n    - { ids.hashes.em: present }`, recs).pass).toBe(false);
});

test('ids.hashes.*.matchesIdentity: null means not compared and satisfies neither true nor false', () => {
  const recs = [hit({ ids: { hashes: { em: { present: true, matchesIdentity: null } } } })];
  expect(rule(`expect:\n  must:\n    - { ids.hashes.em.matchesIdentity: true }`, recs).pass).toBe(false);
  expect(rule(`expect:\n  must:\n    - { ids.hashes.em.matchesIdentity: false }`, recs).pass).toBe(false);
  expect(rule(`expect:\n  must:\n    - { ids.hashes.em: present }`, recs).pass).toBe(true);
});

test('possibleRealData scans variables and repeated keys of a persisted-query request', () => {
  const sha = 'a1'.repeat(32);
  const email = createHash('sha256').update('someone.else@example.com').digest('hex');
  const base = 'https://shop.example.com/graphql/persisted';
  const post = (body: unknown) => request({ method: 'POST', url: base, resourceType: 'fetch', postData: JSON.stringify(body) });
  expect(realDataPasses(post({ id: sha, variables: { customer: { id: email } } }))).toBe(false);
  expect(realDataPasses(post({ id: sha, variables: { sha256Hash: email } }))).toBe(false);
  expect(realDataPasses(post([{ id: sha }, { id: sha, variables: { id: email } }]))).toBe(false);
  expect(realDataPasses(post({ id: sha }))).toBe(true);
  expect(realDataPasses(post([{ id: sha }, { id: sha }]))).toBe(true);
  expect(realDataPasses(request({ url: `${base}?id=${sha}&variables=${encodeURIComponent(JSON.stringify({ id: email }))}`, resourceType: 'fetch' }))).toBe(false);
  expect(realDataPasses(request({ url: `${base}?v=${encodeURIComponent(JSON.stringify({ id: sha }))}&v=${email}`, resourceType: 'fetch' }))).toBe(false);
  expect(realDataPasses(request({ url: `${base}?id=${sha}&id=${email}`, resourceType: 'fetch' }))).toBe(false);
});

test('possibleRealData does not skip a digest after "=" or in a pixel file name', () => {
  const email = createHash('sha256').update('someone.else@example.com').digest('hex');
  expect(realDataPasses(request({ url: `https://px.tracker.example/tr/em=${email}.gif`, resourceType: 'ping' }))).toBe(false);
  expect(realDataPasses(request({ url: `https://px.tracker.example/tr/u-${email}.gif`, resourceType: 'image' }))).toBe(false);
  expect(realDataPasses(request({ url: `https://px.tracker.example/tr/em=${email}.js`, resourceType: 'script' }))).toBe(false);
  expect(realDataPasses(request({ url: `https://px.tracker.example/tr/u-${email}.json`, resourceType: 'ping' }))).toBe(false);
  expect(realDataPasses(request({ url: `https://shop.example.com/img/logo-${email}.png`, resourceType: 'image' }))).toBe(true);
});

test('a builtin set to warn still runs and records its severity', () => {
  const bad = hit({ page: SANDBOX });
  const find = (yaml: string) => run(yaml, [bad]).find((r) => r.expectation === 'builtin: sandboxPageUrl')!;
  const warned = find('start: /\noptions: { builtins: { sandboxPageUrl: warn } }');
  expect(warned).toMatchObject({ pass: false, severity: 'warn', evidence: [bad.hit.id] });
  expect(find('start: /').severity).toBe('fail');
});

test('builtins rejects unknown names and severities', () => {
  expect(() => parseScenario('start: /\noptions: { builtins: { nope: warn } }')).toThrow(/unknown builtin check/);
  expect(() => parseScenario('start: /\noptions: { builtins: { sandboxPageUrl: off } }')).toThrow(/fail or warn/);
  expect(() => parseScenario('start: /\noptions: { builtins: warn }')).toThrow(/mapping/);
});

test('effectiveConsentAt gives the evaluator state for a hit near a boundary, with a custom grace window', () => {
  const epochs = [epoch(0, 1000, 'undecided'), epoch(1000, null, denied)];
  const boundary = hit({ vendor: 'meta', t: 980 });
  const q = 'expect:\n  must:\n    - { vendor: meta, consent.analytics: denied }';
  for (const [graceMs, expected] of [[50, 'denied'], [10, 'unknown']] as const) {
    expect(effectiveConsentAt(boundary.hit, epochs, graceMs).analytics).toBe(expected);
    const [result] = evaluate([boundary.hit, boundary.req, ...epochs] as never, parseScenario(`start: /\n${q}`), { identity, graceWindowMs: graceMs });
    expect(result?.pass).toBe(expected === 'denied');
  }
  const own = hit({ vendor: 'ga4', t: 980, consent: { ...allUnknown, analytics: 'granted' } });
  expect(effectiveConsentAt(own.hit, epochs, 50)).toMatchObject({ analytics: 'granted', ads: 'unknown' });
});

test('sentBy selects browser hits or server container hits, and no sentBy selects both', () => {
  const browserHit = hit({ vendor: 'ga4', t: 100 });
  const serverHit = hit({ vendor: 'ga4', t: 200 }, { captured: 'serverContainer', url: 'https://www.google-analytics.com/g/collect' });
  const records = [browserHit, serverHit, epoch(0, null, 'undecided')];
  const evidence = (filter: string) => rule(`expect:\n  must:\n    - { vendor: ga4, ${filter} }`, records).evidence;
  expect(evidence('sentBy: browser')).toEqual([browserHit.hit.id]);
  expect(evidence('sentBy: server')).toEqual([serverHit.hit.id]);
  expect(evidence('count: 2')).toHaveLength(2);
  expect(rule('expect:\n  mustNot:\n    - { vendor: ga4, host: www.google-analytics.com, sentBy: browser }', records).pass).toBe(true);
  expect(rule('expect:\n  mustNot:\n    - { vendor: ga4, host: www.google-analytics.com }', records).pass).toBe(false);
});

test('a scoped sentBy: browser rule gets no probable-link note, and a sentBy: server rule still does', () => {
  const via = hit({ vendor: 'meta', t: 1500 });
  const sent = hit({ vendor: 'meta-capi', t: 500, via: { hitId: via.hit.id, by: 'eventId', confidence: 'probable' } }, { captured: 'serverContainer' });
  const records = [via, sent, epoch(0, 1000, denied), epoch(1000, null, granted)];
  const browserRule = rule('expect:\n  mustNot:\n    - { vendor: meta-capi, sentBy: browser, in: epoch(denied) }', records);
  expect(browserRule.note).toBeUndefined();
  expect(rule('expect:\n  mustNot:\n    - { vendor: meta-capi, sentBy: server, in: epoch(denied) }', records).note).toBe('serverSendProbableLink');
});

test.each([
  ['a relative page', '/web-pixels@abc/sandbox/modern/account/pw-test%40example.test?email=pw-test%40example.test', '/web-pixels@abc/sandbox/modern/account/(other)'],
  ['a protocol-relative page', '//shop.example.com/web-pixels@abc/sandbox/modern/orders/0123456789abcdef0123456789abcdef?sid=1', 'shop.example.com/web-pixels@abc/sandbox/modern/orders/(other)'],
  ['an absolute page', 'https://shop.example.com/web-pixels@abc/sandbox/modern/account/pw-test@example.test', 'shop.example.com/web-pixels@abc/sandbox/modern/account/(other)'],
])('the sandboxPageUrl message masks value-like path segments of %s', (_form, page, shown) => {
  const message = run('start: /', [hit({ page })]).find((r) => r.expectation === 'builtin: sandboxPageUrl')!.message;
  expect(message).toContain(shown);
  expect(message).not.toMatch(/pw-test|0123456789abcdef|email|sid/);
});

test('a possibleRealDataPush flag leaves the possibleRealData check passing', () => {
  const flag: Flag = { type: 'flag', id: newId('flag'), runId, kind: 'possibleRealDataPush', recordIds: ['dle_P1'], detail: 'dataLayer push dle_P1 carries 1 email value(s)' };
  const check = evaluate([flag], parseScenario('start: /'), { identity }).find((r) => r.expectation === 'builtin: possibleRealData')!;
  expect(check.pass).toBe(true);
});

function pushAt(t: number, event = 'purchase'): DataLayerEvent {
  return {
    type: 'dataLayerEvent', id: newId('dataLayerEvent'), runId, stepId: null, t, event, gtmUniqueEventId: null,
    args: ['event', event, { ecommerce: { value: 1 } }], isConsentCommand: false, frame: { main: true, n: 0 },
  };
}

function stepAt(label: string, startedAt: number, endedAt: number): Step {
  return { type: 'step', id: newId('step'), runId, index: 0, label, startedAt, endedAt } as unknown as Step;
}

function hookFlag(kind: Flag['kind'], recordIds: string[] = []): Flag {
  return { type: 'flag', id: newId('flag'), runId, kind, recordIds, detail: 'fake' };
}

const steps = `steps:\n  - { visit: /, label: first }\n  - { visit: /, label: second }\n`;
const purchaseRule = (extra = '', kind = 'mustNot') => `${steps}expect:\n  ${kind}:\n    - { dataLayer: { event: purchase }${extra} }`;

test('a mustNot dataLayer rule that passes while the hook is incomplete warns, and plainly passes otherwise', () => {
  const plain = rule(purchaseRule(), [stepAt('first', 0, 1000), stepAt('second', 1000, 2000)]);
  expect(plain.pass).toBe(true);
  expect(plain.severity).toBeUndefined();

  const loader = request({ t: 100 });
  for (const flag of [hookFlag('dataLayerIncomplete'), hookFlag('dataLayerNotHooked', [loader.id])]) {
    const warned = rule(purchaseRule(), [stepAt('first', 0, 1000), loader, flag]);
    expect(warned).toMatchObject({ pass: false, severity: 'warn' });
    expect(warned.message).toContain('could not all be read');
  }

  const first = { ...stepAt('first', 0, 1000), id: 'stp_first' };
  const second = { ...stepAt('second', 1000, 2000), id: 'stp_second' };
  const beforeEnd = request({ t: 500, stepId: first.id as never });
  const afterEnd = request({ t: 1500, stepId: second.id as never });
  const scoped = (loader: Request) => rule(purchaseRule(', after: first'), [first, second, loader, hookFlag('dataLayerNotHooked', [loader.id])]);
  expect(scoped(beforeEnd).severity).toBeUndefined();
  expect(scoped(beforeEnd).pass).toBe(true);
  expect(scoped(afterEnd)).toMatchObject({ pass: false, severity: 'warn' });
});

test('an unhooked layer stays in scope after a later non-visit step, until the next navigation', () => {
  const waits = `steps:\n  - { visit: /, label: first }\n  - { wait: 1s, label: later }\n  - { visit: /, label: next }\n`;
  const text = `${waits}expect:\n  mustNot:\n    - { dataLayer: { event: purchase }, after: later }`;
  const loader = request({ t: 100 });
  const recs = (over: Step[]) => [...over, loader, hookFlag('dataLayerNotHooked', [loader.id])];
  const sameDocument = rule(text, recs([stepAt('first', 0, 50), stepAt('later', 1000, 2000), stepAt('next', 3000, 4000)]));
  expect(sameDocument).toMatchObject({ pass: false, severity: 'warn' });
  const nextDocument = rule(text, recs([stepAt('first', 0, 50), stepAt('later', 1000, 2000), stepAt('next', 500, 600)]));
  expect(nextDocument.severity).toBeUndefined();
});

test('a failing mustNot dataLayer rule stays a fail with the hook incomplete, and a must rule is not changed', () => {
  const failing = rule(purchaseRule(), [stepAt('first', 0, 1000), pushAt(100), hookFlag('dataLayerIncomplete')]);
  expect(failing.pass).toBe(false);
  expect(failing.severity).toBeUndefined();
  const must = rule(purchaseRule('', 'must'), [stepAt('first', 0, 1000), hookFlag('dataLayerIncomplete')]);
  expect(must.pass).toBe(false);
  expect(must.severity).toBeUndefined();
});

test('a dataLayer rule never gets a server-send note, while a hit rule on the same records does', () => {
  const via = hit({ vendor: 'meta', t: 1100 });
  const probable = hit({ vendor: 'meta-capi', t: 1200, via: { hitId: via.hit.id, by: 'eventId', confidence: 'probable' } }, { captured: 'serverContainer' });
  const unlinked = hit({ vendor: 'meta', t: 1500 }, { captured: 'serverContainer' });
  const records = [stepAt('first', 900, 1000), epoch(0, 1000, 'undecided'), epoch(1000, null, granted), via, probable, unlinked, pushAt(1200), pushAt(100)];
  const hitRule = run(`start: /\n${steps}expect:\n  mustNot:\n    - { vendor: meta, before: consent }`, records)[0]!;
  expect(hitRule).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
  for (const kind of ['mustNot', 'must'])
    for (const scope of ['before: consent', 'after: first']) {
      const r = run(`start: /\n${steps}expect:\n  ${kind}:\n    - { dataLayer: { event: purchase }, ${scope} }`, records)[0]!;
      expect(r.note, `${kind} ${scope}`).toBeUndefined();
      expect(r.severity, `${kind} ${scope}`).toBeUndefined();
    }
  const early = run(`start: /\n${steps}expect:\n  mustNot:\n    - { dataLayer: { event: purchase }, before: consent }`, records)[0]!;
  expect(early.pass).toBe(false);
  expect(early.evidence).toHaveLength(1);
  expect(run(`start: /\n${steps}expect:\n  mustNot:\n    - { dataLayer: { event: purchase }, after: first }`, records)[0]!.evidence).toHaveLength(1);
});

const WINDOW_TIMES = [0, 949, 950, 1000, 1001, 1049, 1050, 1051, 1999, 2000, 2001, 2999, 3000, 3001];
const WINDOW_SCOPES = ['before: consent', 'in: epoch(undecided)', 'in: epoch(granted)', 'after: lbl', 'from: lbl'];

const labelled = 'steps:\n  - { visit: /, label: lbl }\n';

function windowVerdict(scope: string, t: number, body: string): boolean {
  const req = request({ t, url: 'http://localhost:3000/session/start' });
  const response = { type: 'response', id: newId('response'), requestId: req.id, status: 204, setCookieNames: ['_c'] };
  const records = [epoch(0, 1000, 'undecided'), epoch(1000, null, granted), stepAt('lbl', 2000, 3000), pushAt(t), req, response];
  return run(`start: /\n${labelled}expect:\n  mustNot:\n    - { ${body}, ${scope} }`, records)[0]!.pass;
}

test.each(WINDOW_SCOPES.flatMap((scope) => WINDOW_TIMES.map((t) => [scope, t] as const)))('%s at t=%i selects a push as it selects a cookie', (scope, t) => {
  expect(windowVerdict(scope, t, 'dataLayer: { event: purchase }')).toBe(windowVerdict(scope, t, 'cookie: _c'));
});

test.each(WINDOW_SCOPES)('%s passes at some times and fails at others, so the table above compares real verdicts', (scope) => {
  const verdicts = new Set(WINDOW_TIMES.map((t) => windowVerdict(scope, t, 'dataLayer: { event: purchase }')));
  expect(verdicts).toEqual(new Set([true, false]));
});

const LOADER_URL = 'https://www.googletagmanager.com/gtm.js?id=GTM-PWTEST1&l=myLayer';
const navigation = (t: number) => request({ t, resourceType: 'document', frame: { main: true, n: 0 } } as Partial<Request>);
const loaderAt = (t: number) => request({ t, url: LOADER_URL });
const purchasePush = (t: number): DataLayerEvent => ({
  type: 'dataLayerEvent', id: newId('dataLayerEvent'), runId, stepId: null, t, event: 'purchase', gtmUniqueEventId: null,
  args: [{ event: 'purchase', ecommerce: { value: 10 } }], isConsentCommand: false, frame: { main: true, n: 0 },
});
const stepRec = (label: string, index: number, startedAt: number, endedAt: number) => ({ ...stepAt(label, startedAt, endedAt), index });

test.each([
  ['before: consent', 'before: consent'],
  ['in: epoch(undecided)', 'in: epoch(undecided)'],
] as const)('a mustNot dataLayer rule %s warns for a loader after the answer on the same document, and passes after a navigation', (_n, scope) => {
  const text = `steps:\n  - { visit: /, label: first }\n  - { consent: accept, label: accept }\nexpect:\n  mustNot:\n    - { dataLayer: { event: purchase }, ${scope} }`;
  const loader = loaderAt(2000);
  const base = [stepRec('first', 1, 0, 500), stepRec('accept', 2, 1000, 1100), epoch(0, 1000, 'undecided'), epoch(1000, null, granted), loader, hookFlag('dataLayerNotHooked', [loader.id])];
  const warned = rule(text, base);
  expect(warned).toMatchObject({ pass: false, severity: 'warn' });
  expect(warned.message).toContain('could not all be read');
  const separated = rule(text, [...base, navigation(1500)]);
  expect(separated.pass).toBe(true);
  expect(separated.severity).toBeUndefined();
});

test('a mustNot dataLayer rule from: warns for a loader on the scope start document, and passes after a navigation', () => {
  const text = `steps:\n  - { wait: 1s, label: first }\n  - { wait: 1s, label: later }\nexpect:\n  mustNot:\n    - { dataLayer: { event: purchase }, from: later }`;
  const loader = loaderAt(500);
  const base = [stepRec('first', 1, 0, 1000), { ...stepRec('later', 2, 2000, 3000) }, { ...loader, stepId: 'stp_first' }, hookFlag('dataLayerNotHooked', [loader.id])];
  const warned = rule(text, base);
  expect(warned).toMatchObject({ pass: false, severity: 'warn' });
  expect(warned.message).toContain('could not all be read');
  const separated = rule(text, [...base, navigation(1500)]);
  expect(separated.pass).toBe(true);
  expect(separated.severity).toBeUndefined();

  const visitText = (nav: string) => `steps:\n  - { wait: 1s, label: first }\n  - ${nav}\n  - { wait: 1s, label: later }\nexpect:\n  mustNot:\n    - { dataLayer: { event: purchase }, from: later }`;
  const withNav = [stepRec('first', 1, 0, 1000), stepRec('nav', 2, 1500, 1600), stepRec('later', 3, 2000, 3000), loader, hookFlag('dataLayerNotHooked', [loader.id])];
  const byVisit = rule(visitText('{ visit: /two, label: nav }'), withNav);
  expect(byVisit.pass).toBe(true);
  expect(byVisit.severity).toBeUndefined();
  expect(rule(visitText('{ wait: 1s, label: nav }'), withNav)).toMatchObject({ pass: false, severity: 'warn' });
});

test('a mustNot dataLayer rule after: warns for a loader on the same document, and passes after a main-frame document request', () => {
  const text = `steps:\n  - { wait: 1s, label: first }\n  - { wait: 1s, label: second }\nexpect:\n  mustNot:\n    - { dataLayer: { event: purchase }, after: first }`;
  const loader = loaderAt(500);
  const base = [stepRec('first', 1, 100, 1000), stepRec('second', 2, 1000, 2000), loader, hookFlag('dataLayerNotHooked', [loader.id])];
  expect(rule(text, base)).toMatchObject({ pass: false, severity: 'warn' });
  const separated = rule(text, [...base, navigation(800)]);
  expect(separated.pass).toBe(true);
  expect(separated.severity).toBeUndefined();
});

describe('an embedded-frame loader and a main-frame navigation of its page', () => {
  const text = `steps:\n  - { wait: 1s, label: first }\n  - { wait: 1s, label: second }\nexpect:\n  mustNot:\n    - { dataLayer: { event: purchase }, after: first }`;
  type Frame = NonNullable<Request['frame']>;
  const iframe: Frame = { main: false, n: 1, page: 0 };
  const mainDoc = (t: number, frame: Frame, extra: Partial<Request> = {}) => request({ t, resourceType: 'document', frame, ...extra } as Partial<Request>);
  const verdict = (loaderFrame: Frame, requests: Request[]) => {
    const loader = request({ t: 500, url: LOADER_URL, frame: loaderFrame } as Partial<Request>);
    return rule(text, [stepRec('first', 1, 100, 1000), stepRec('second', 2, 1000, 2000), loader, hookFlag('dataLayerNotHooked', [loader.id]), ...requests]);
  };
  const warned = (r: ReturnType<typeof verdict>) => {
    expect(r).toMatchObject({ pass: false, severity: 'warn' });
    expect(r.message).toContain('could not all be read');
  };
  const passed = (r: ReturnType<typeof verdict>) => {
    expect(r.pass).toBe(true);
    expect(r.severity).toBeUndefined();
    expect(r.message).not.toContain('could not all be read');
  };

  test('is bounded by a later main-frame document request on the same page', () => {
    passed(verdict(iframe, [mainDoc(800, { main: true, n: 0, page: 0 })]));
  });

  test('stays unbounded for a request on another page', () => {
    const doc = mainDoc(800, { main: true, n: 0, page: 1 });
    expect(doc.frame?.page).toBe(1);
    warned(verdict(iframe, [doc]));
  });

  test('stays unbounded for an aborted request', () => {
    const doc = mainDoc(800, { main: true, n: 0, page: 0 }, { outcome: 'failed', failure: 'net::ERR_ABORTED' });
    expect(doc.failure).toBe('net::ERR_ABORTED');
    warned(verdict(iframe, [doc]));
  });

  test('stays unbounded when the loader has no page', () => {
    const bare: Frame = { main: false, n: 1 };
    expect('page' in bare).toBe(false);
    warned(verdict(bare, [mainDoc(800, { main: true, n: 0, page: 0 })]));
  });

  test('stays unbounded when the request has no page', () => {
    const bare: Frame = { main: true, n: 0 };
    expect('page' in bare).toBe(false);
    warned(verdict(iframe, [mainDoc(800, bare)]));
  });

  test('a main-frame loader is bounded by the main frame only', () => {
    const top: Frame = { main: true, n: 0, page: 0 };
    passed(verdict(top, [mainDoc(800, { main: true, n: 0, page: 0 })]));
    const popup = mainDoc(800, { main: true, n: 2, page: 1 });
    expect(popup.frame?.n).not.toBe(top.n);
    expect(popup.frame?.page).toBe(1);
    warned(verdict(top, [popup]));
  });

  test('an iframe loader is bounded by a document request of its own frame', () => {
    passed(verdict(iframe, [mainDoc(800, { main: false, n: 1, page: 0 })]));
  });

  test('a visit step still ends the document of an iframe loader', () => {
    const visitText = `steps:\n  - { wait: 1s, label: first }\n  - { visit: /next, label: second }\nexpect:\n  mustNot:\n    - { dataLayer: { event: purchase }, after: second }`;
    const loader = request({ t: 500, url: LOADER_URL, frame: iframe } as Partial<Request>);
    const records = [stepRec('first', 1, 100, 400), stepRec('second', 2, 600, 2000), loader, hookFlag('dataLayerNotHooked', [loader.id])];
    expect(records.some((r) => r.type === 'request' && r !== loader)).toBe(false);
    const r = rule(visitText, records);
    expect(r.pass).toBe(true);
    expect(r.severity).toBeUndefined();
  });
});

const MUST_SCOPES = [
  ['before: consent', 300, 2000],
  ['in: epoch(undecided)', 300, 2000],
  ['after: later', 3500, 500],
  ['from: later', 2500, 500],
  ['', 2500, 500],
] as const;
const MUST_RULES = [
  '{ event: purchase, types: { ecommerce.value: number } }',
  '{ event: purchase }, count: "<=1"',
  '{ event: purchase }, count: 1',
];

test.each(MUST_RULES.flatMap((body) => MUST_SCOPES.map(([scope, pushT, loaderT]) => [body, scope, pushT, loaderT] as const)))(
  'a must dataLayer rule %s %s with an unhooked loader warns, and passes after a navigation',
  (body, scope, pushT, loaderT) => {
    const text = `steps:\n  - { wait: 1s, label: first }\n  - { wait: 1s, label: later }\nexpect:\n  must:\n    - { dataLayer: ${body}${scope ? `, ${scope}` : ''} }`;
    const loader = loaderAt(loaderT);
    const push = purchasePush(pushT);
    const base = [stepRec('first', 1, 0, 500), stepRec('later', 2, 2000, 3000), epoch(0, 1000, 'undecided'), epoch(1000, null, granted), push, loader];
    const plain = rule(text, base);
    expect(plain.pass).toBe(true);
    expect(plain.severity).toBeUndefined();
    expect(plain.evidence).toEqual([push.id]);
    const warned = rule(text, [...base, hookFlag('dataLayerNotHooked', [loader.id])]);
    expect(warned).toMatchObject({ pass: false, severity: 'warn', evidence: [push.id] });
    expect(warned.message).toContain('could not all be read');
    const separated = rule(text, [...base, hookFlag('dataLayerNotHooked', [loader.id]), navigation(1500)]);
    if (scope === '') expect(separated).toMatchObject({ pass: false, severity: 'warn' });
    else {
      expect(separated.pass).toBe(true);
      expect(separated.severity).toBeUndefined();
      expect(separated.evidence).toEqual([push.id]);
    }
  },
);

test('a must dataLayer rule with only has and a lower count bound stays a plain pass while the hook is incomplete', () => {
  const loader = loaderAt(500);
  const push = purchasePush(2500);
  const hooks = [[hookFlag('dataLayerNotHooked', [loader.id])], [hookFlag('dataLayerIncomplete')]];
  for (const flags of hooks) {
    const records = [push, loader, ...flags];
    for (const extra of ['', ', count: ">=1"']) {
      const r = rule(`expect:\n  must:\n    - { dataLayer: { event: purchase, has: [ecommerce.value] }${extra} }`, records);
      expect(r.pass, extra).toBe(true);
      expect(r.severity).toBeUndefined();
      expect(r.evidence).toEqual([push.id]);
    }
    for (const body of ['{ event: purchase, has: [ecommerce.value] }, count: "<=1"', '{ event: purchase, has: [ecommerce.value], types: { ecommerce.value: number } }']) {
      const r = rule(`expect:\n  must:\n    - { dataLayer: ${body} }`, records);
      expect(r).toMatchObject({ pass: false, severity: 'warn', evidence: [push.id] });
      expect(r.message).toContain('could not all be read');
    }
  }
});

test('earlyIdentityPush runs before possibleRealData and passes with a message when there is no identity', () => {
  const epochs = [{ type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 0, endT: null, source: 'test', label: 'undecided', state: allUnknown } as EvalEpoch];
  const push: DataLayerEvent = { type: 'dataLayerEvent', id: newId('dataLayerEvent'), runId, stepId: null, t: 10, event: 'login', gtmUniqueEventId: null, args: [{ user: { email: identity.email } }], isConsentCommand: false };
  const named = (options: { identity?: typeof identity }) =>
    evaluate([...epochs, push], parseScenario('start: /'), options).filter((r) => /earlyIdentityPush|possibleRealData/.test(r.expectation));
  expect(named({ identity }).map((r) => [r.expectation, r.pass])).toEqual([['builtin: earlyIdentityPush', false], ['builtin: possibleRealData', true]]);
  const without = named({});
  expect(without.map((r) => r.expectation)).toEqual(['builtin: earlyIdentityPush', 'builtin: possibleRealData']);
  expect(without[0]!.pass).toBe(true);
  expect(without[0]!.message).toMatch(/pushes before consent were not judged/);
});

describe('a server tag rule with no server report', () => {
  const OLD = 'cannot evaluate: no tag report from any container on the server side.';
  const container = { image: 'ok', startedAt: 0, requests: 0, passThrough: { serverjs: 0, config: 0, destination: 0 }, refused: 0, unlinked: 0 };
  const scenario = parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { tag: { id: "11", side: server } }\n');
  const verdict = (runFields: object) => {
    const record = { type: 'run', id: runId, networkMode: 'server', ...runFields };
    return { record, result: evaluate([record] as never, scenario).find((r) => r.expectation.startsWith('must: '))! };
  };
  const withHost = parseScenario('start: /\noptions: { serverHosts: [sgtm.example.com] }\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { tag: { id: "11", side: server } }\n');
  const plain = verdict({});

  test('a run with no container keeps the old message', () => {
    expect(plain.record).not.toHaveProperty('serverContainer');
    expect(plain.record).not.toHaveProperty('testServerContainer');
    expect(plain.result).toMatchObject({ pass: false, note: 'noServerTagReports', message: OLD });
  });

  test.each([
    ['a server container without an error', { serverContainer: container }],
    ['the stand-in container', { testServerContainer: true }],
  ])('%s gives the container-ran message when a request was routed to it', (_name, fields) => {
    const record = { type: 'run', id: runId, networkMode: 'server', ...fields };
    const routed = { type: 'request', id: 'request_routed1', runId, stepId: null, t: 1, method: 'POST', url: 'https://sgtm.example.com/g/collect?tid=G-PWTEST0001', resourceType: 'fetch', frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'stubbed' };
    const response = { type: 'response', id: 'response_routed1', requestId: routed.id, status: 200, setCookieNames: [] };
    const result = evaluate([record, routed, response] as never, withHost).find((r) => r.expectation.startsWith('must: '))!;
    const r = record as { serverContainer?: { error?: string }; testServerContainer?: boolean };
    expect(r.serverContainer?.error === undefined && (r.serverContainer !== undefined || r.testServerContainer === true)).toBe(true);
    expect(result).toMatchObject({ pass: false, note: 'noServerTagReports' });
    expect(result.severity).toBe(plain.result.severity);
    expect(result.message).toMatch(/\bran\b/i);
    expect(result.message).toMatch(/preview/i);
  });

  test('a container that rejected most browser requests keeps the old message', () => {
    const request = (i: number) => ({ type: 'request', id: `request_rej${i}`, runId, stepId: null, t: 1, method: 'POST', url: 'https://sgtm.example.com/g/collect?tid=G-PWTEST0001', resourceType: 'fetch', frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'stubbed' });
    const response = (i: number) => ({ type: 'response', id: `response_rej${i}`, requestId: `request_rej${i}`, status: 400, setCookieNames: [] });
    const records = [{ type: 'run', id: runId, networkMode: 'server', serverContainer: container }, request(1), request(2), response(1), response(2)];
    const result = evaluate(records as never, withHost).find((r) => r.expectation.startsWith('must: '))!;
    expect(evaluate(records as never, withHost).some((r) => r.expectation === 'builtin: serverContainerRejected' && !r.pass)).toBe(true);
    expect(result).toMatchObject({ pass: false, note: 'noServerTagReports', message: OLD });
  });

  test('a container that failed keeps the old message', () => {
    const { record, result } = verdict({ serverContainer: { ...container, error: 'exited' } });
    expect((record as unknown as { serverContainer: { error?: string } }).serverContainer.error).toBe('exited');
    expect(result).toMatchObject({ pass: false, note: 'noServerTagReports', message: OLD });
    expect(result.severity).toBe(plain.result.severity);
  });
});

describe('a server tag rule when no request reached the container', () => {
  const IDLE_START = 'cannot evaluate: no request reached the server container';
  const RAN = 'cannot evaluate: the server container ran and sent no tag report from any container on the server side. The likely cause is a config that serves the published version, not the workspace preview.';
  const container = { image: 'ok', startedAt: 0, requests: 0, passThrough: { serverjs: 0, config: 0, destination: 0 }, refused: 0, unlinked: 0 };
  const scenarioOf = (side: string) => parseScenario(`start: /\noptions: { serverHosts: [sgtm.example.com] }\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { tag: { id: "11", side: ${side} } }\n`);
  const runRecord = (over: { consentCell?: string } = {}) => ({ type: 'run', id: runId, networkMode: 'server', serverContainer: container, ...over });
  const request = (outcome: string) => ({ type: 'request', id: 'request_idle1', runId, stepId: null, t: 1, method: 'POST', url: 'https://sgtm.example.com/g/collect?tid=G-PWTEST0001', resourceType: 'fetch', frameUrl: null, initiator: null, headers: {}, postData: null, outcome });
  const response = { type: 'response', id: 'response_idle1', requestId: 'request_idle1', status: 200, setCookieNames: [] };
  const judge = (records: object[], side = 'server') => evaluate(records as never, scenarioOf(side)).find((r) => r.expectation.startsWith('must: '))!;

  test('a container with no request gives the idle message', () => {
    const records = [runRecord()];
    expect(records.some((r) => r.type === 'request')).toBe(false);
    const result = judge(records);
    expect(result).toMatchObject({ pass: false, note: 'noServerTagReports' });
    expect(result.message?.startsWith(IDLE_START)).toBe(true);
    expect(result.message).not.toContain('published');
  });

  test('a routed request keeps the container-ran message', () => {
    expect(judge([runRecord(), request('stubbed'), response])).toMatchObject({ pass: false, note: 'noServerTagReports', message: RAN });
  });

  test('a passed request does not count', () => {
    const records = [runRecord(), request('passed'), response];
    expect(records[1]).toMatchObject({ outcome: 'passed' });
    expect(judge(records).message).toBe(judge([runRecord()]).message);
    expect(judge(records).message?.startsWith(IDLE_START)).toBe(true);
  });

  test('the stand-in container with no request gives the idle message', () => {
    const records = [{ type: 'run', id: runId, networkMode: 'server', testServerContainer: true }];
    expect(records[0]).not.toHaveProperty('serverContainer');
    expect(judge(records).message?.startsWith(IDLE_START)).toBe(true);
  });

  test('a reject cell adds the sentence and an accept cell does not', () => {
    const accept = runRecord({ consentCell: 'accept' });
    expect(accept.consentCell).toBe('accept');
    expect(judge([accept]).message?.endsWith('A reject cell may send nothing by design.')).toBe(false);
    expect(judge([runRecord({ consentCell: 'reject' })]).message?.endsWith('A reject cell may send nothing by design.')).toBe(true);
  });

  test('a web rule keeps noTagReports', () => {
    expect(judge([runRecord()], 'web')).toMatchObject({ note: 'noTagReports' });
  });
});

describe('meta-gateway body.only', () => {
  const fields = ['event_name', 'event_meta_info.pw_fixture', 'fb.pixel_id', 'smart_setup.pw_fixture', 'website_context.location'];
  const gatewayHit = (vendor: string) => hit({ vendor, event: 'PageView', fields, fieldsComplete: true } as Partial<Hit>);

  test('ignores the website context, smart setup and event meta fields on a gateway hit', () => {
    const h = gatewayHit('meta-gateway');
    const byEvent = rule('expect:\n  must:\n    - { event: PageView, body.only: [event_name, fb.pixel_id] }', [h]);
    expect(byEvent.pass).toBe(true);
    const byVendor = rule('expect:\n  must:\n    - { vendor: meta-gateway, body.only: [event_name, fb.pixel_id] }', [h]);
    expect(byVendor.pass).toBe(true);
  });

  test('does not ignore them on another vendor', () => {
    const h = gatewayHit('meta-capi');
    expect(h.hit.fields).toContain('website_context.location');
    const r = rule('expect:\n  must:\n    - { event: PageView, body.only: [event_name, fb.pixel_id] }', [h]);
    expect(r.pass).toBe(false);
    expect(r.message).toContain('website_context.location');
  });
});

describe('meta-sgtm body.only', () => {
  const ignored = ['user_agent', 'meta_data.ad_storage', 'meta_data.ad_user_data'];
  const kept = ['event_id', 'event_name', 'meta_data.pixel_id', 'page_location'];
  const sgtmHit = (vendor: string, fields: string[]) => hit({ vendor, event: 'PageView', fields, fieldsComplete: true } as Partial<Hit>);
  const list = '[event_id, event_name, meta_data.pixel_id, page_location]';

  test('ignores the user agent and the two storage fields on a meta-sgtm hit', () => {
    const h = sgtmHit('meta-sgtm', [...kept, ...ignored]);
    const r = rule(`expect:\n  must:\n    - { vendor: meta-sgtm, body.only: ${list} }`, [h]);
    expect(r.pass).toBe(true);
    const byEvent = rule(`expect:\n  must:\n    - { event: PageView, body.only: ${list} }`, [h]);
    expect(byEvent.pass).toBe(true);
  });

  test('a field beyond the three is named', () => {
    const h = sgtmHit('meta-sgtm', [...kept, ...ignored, 'page_referrer']);
    const r = rule(`expect:\n  must:\n    - { vendor: meta-sgtm, body.only: ${list} }`, [h]);
    expect(r.pass).toBe(false);
    expect(r.message).toContain('page_referrer');
    for (const name of ignored) expect(r.message).not.toContain(name);
  });

  test('does not ignore them on another vendor', () => {
    const h = sgtmHit('meta-capi', [...kept, ...ignored]);
    expect(h.hit.fields).toContain('user_agent');
    const r = rule(`expect:\n  must:\n    - { event: PageView, body.only: ${list} }`, [h]);
    expect(r.pass).toBe(false);
    expect(r.message).toContain('user_agent');
  });
});

describe('possibleRealData groups', () => {
  const sha = hashEmail('pw-other.user@example.test').hex;
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  const run = { type: 'run', id: runId, site: 'https://www.shop.example', identity } as unknown as Run;
  const message = (records: unknown[], yaml = 'start: /', withIdentity = true) =>
    find(evaluate(records as never, parseScenario(yaml), withIdentity ? { identity } : {})).message;
  const at = (url: string, over: Partial<Request> = {}) => request({ url, ...over });

  test('counts the findings and groups them by field and host', () => {
    const records = [1, 2, 3].flatMap(() => [at(`https://a.tracker.example/p?hx=${sha}`), at(`https://b.tracker.example/p?hx=${sha}`)]);
    const text = message(records);
    expect(text).toContain('found 6: ');
    expect(text).toContain('hx at a.tracker.example x3');
    expect(text).toContain('hx at b.tracker.example x3');
    expect(text).not.toContain(sha);
  });

  test('sorts by count, then text, shows five groups and counts the rest', () => {
    const records = ['z', 'z', 'a', 'b', 'c', 'd', 'e', 'f'].map((h) => at(`https://${h}.tracker.example/p?hx=${sha}`));
    const text = message(records);
    const order = ['z2', 'a1', 'b1', 'c1', 'd1'].map((g) => text!.indexOf(`hx at ${g[0]}.tracker.example x${g[1]}`));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(text).not.toContain('e.tracker');
    expect(text).toContain('found 8: ');
    expect(text).toContain('; and 2 more groups.');
  });

  test('a finding with two places counts once in each group', () => {
    const other = hashEmail('pw-third.user@example.test').hex;
    const text = message([at(`https://px.tracker.example/c/p?hx=${sha}`, { method: 'POST', postData: `hy=${other}` })]);
    expect(text).toContain('found 1: ');
    expect(text).toContain('hx at px.tracker.example x1');
    expect(text).toContain('hy at px.tracker.example x1');
  });

  test('marks a first party URL group and adds the landing URL sentence', () => {
    for (const host of ['sgtm.shop.example', 'shop.example']) {
      const text = message([run, at(`https://${host}/c/${sha}/p`)]);
      expect(text).toContain(`the URL at ${host} x1 (first party)`);
      expect(text).toMatch(/\(first party\).*landing URL/);
    }
    const listed = message([run, at(`https://tracker.example/c/${sha}/p`)], 'start: /\noptions:\n  firstPartyHosts: [tracker.example]');
    expect(listed).toContain('the URL at tracker.example x1 (first party)');
  });

  test('does not mark a third party host as first party', () => {
    const text = message([run, at(`https://tracker.example/c/${sha}/p`)]);
    expect(text).not.toContain('(first party)');
    expect(text).not.toMatch(/landing URL/i);
  });

  test('marks a first party query parameter and body field, and not the same on a third party host', () => {
    const text = message([
      run,
      at(`https://shop.example/c?page_url=${sha}`),
      at('https://shop.example/c', { method: 'POST', postData: JSON.stringify({ page_url: sha }), headers: { 'content-type': 'application/json' } } as never),
    ]);
    expect(text).toContain('page_url at shop.example x2 (first party)');
    expect(text).toContain('. A value sent to a first-party host may come from the landing URL.');
    expect(text?.endsWith('. A value sent to a first-party host may come from the landing URL.')).toBe(true);
    expect(text).not.toContain('A value in a first-party URL');
    expect(text).not.toContain(sha);
  });

  test('a single GET is marked on a first party host and not on a third party host', () => {
    const first = message([run, at(`https://shop.example/c?page_url=${sha}`)]);
    expect(first).toContain('page_url at shop.example x1 (first party)');
    expect(first).toMatch(/landing URL/);
    const third = message([run, at(`https://tracker.example/c?page_url=${sha}`)]);
    expect(third).toContain('page_url at tracker.example x1');
    expect(third).not.toContain('(first party)');
    expect(third).not.toMatch(/landing URL/i);
  });

  test('says one more group in the singular', () => {
    const hosts = (list: string[]) => message(list.map((h) => at(`https://${h}.tracker.example/p?hx=${sha}`)));
    const six = hosts(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(six).toContain('; and 1 more group.');
    expect(six).not.toContain('more groups');
    expect(hosts(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toContain('; and 2 more groups.');
  });

  test('a message whose only marked group is hidden has no landing sentence', () => {
    const records = ['a', 'b', 'c', 'd', 'e'].flatMap((h) => [at(`https://${h}.tracker.example/p?hx=${sha}`), at(`https://${h}.tracker.example/p?hx=${sha}`)]);
    const shop = at(`https://shop.example/c?page_url=${sha}`);
    expect(records.length + 1).toBe(11);
    const text = message([run, ...records, shop]);
    expect(text).toContain('found 11: ');
    expect(text).toContain('; and 1 more group');
    expect(text).not.toContain('page_url at shop.example');
    expect(text).not.toContain('(first party)');
    expect(text).not.toMatch(/landing URL/i);
  });

  test('decides first party on the raw host, not the masked one', () => {
    const text = message([run, at(`https://12345678.shop.example/c/${sha}/p`)]);
    expect(text).toContain('the URL at (other).shop.example x1 (first party)');
    expect(text).not.toContain('12345678');
  });

  const stored = (i: number, firstParty: boolean): Flag => ({
    type: 'flag',
    id: `flg_PWMIX${i}` as Flag['id'],
    runId,
    kind: 'possibleRealData',
    recordIds: [`req_PWMIX${i}`],
    detail: `request req_PWMIX${i} carries 1 hash value(s) that are not from the run identity, in the URL at sgtm.shop.example`,
    realData: { host: 'sgtm.shop.example', places: ['the URL'], firstParty },
  });

  test('a group is first party only when all its findings are', () => {
    const mixed = message([stored(0, true), stored(1, false)], 'start: /', false);
    expect(mixed).toContain('the URL at sgtm.shop.example x2');
    expect(mixed).not.toContain('(first party)');
    expect(mixed).not.toMatch(/landing URL/i);
    const both = message([stored(0, true), stored(1, true)], 'start: /', false);
    expect(both).toContain('the URL at sgtm.shop.example x2 (first party)');
  });

  const field = (i: number, firstParty: boolean): Flag => ({ ...stored(i, firstParty), realData: { host: 'sgtm.shop.example', places: ['page_url'], firstParty } });

  test('a named field group marks first party only when all its findings are', () => {
    const both = message([field(0, true), field(1, true)], 'start: /', false);
    expect(both).toContain('page_url at sgtm.shop.example x2 (first party)');
    const mixedFlags = [field(0, true), field(1, false)];
    expect(mixedFlags.filter((f) => f.realData!.firstParty)).toHaveLength(1);
    expect(mixedFlags.filter((f) => !f.realData!.firstParty)).toHaveLength(1);
    const mixed = message(mixedFlags, 'start: /', false);
    expect(mixed).toContain('page_url at sgtm.shop.example x2');
    expect(mixed).not.toContain('(first party)');
    expect(mixed).not.toMatch(/landing URL/i);
  });

  test('the landing sentence appears once for several marked groups', () => {
    const url = stored(0, true);
    const text = message([url, field(1, true)], 'start: /', false);
    expect(text).toContain('the URL at sgtm.shop.example x1 (first party)');
    expect(text).toContain('page_url at sgtm.shop.example x1 (first party)');
    expect(text?.split('may come from the landing URL').length).toBe(2);
  });

  test('flags without realData are their own groups, shown with their detail', () => {
    const old = (i: number): Flag => ({ type: 'flag', id: `flg_PWOLD${i}` as Flag['id'], runId, kind: 'possibleRealData', recordIds: [`req_PWOLD${i}`], detail: `request req_PWOLD${i} carries 1 hash value(s) that are not from the run identity, in hx at old${i}.tracker.example` });
    const olds = [0, 1, 2, 3, 4, 5, 6].map(old);
    const result = find(evaluate(olds as never, parseScenario('start: /')));
    expect(result.pass).toBe(false);
    expect(result.message).toContain('found 7: ');
    expect(result.message).toContain('in hx at old0.tracker.example');
    expect(result.message).toContain('and 2 more groups');
    expect(result.evidence).toEqual(olds.flatMap((f) => [f.id, ...f.recordIds]));
    expect(olds.every((f) => !('realData' in f))).toBe(true);
    expect(result.message).not.toContain('(first party)');
    expect(result.message).not.toMatch(/landing URL/i);
    const fresh = { ...stored(0, false), realData: { host: 'new.tracker.example', places: ['hx'], firstParty: false } };
    const next = message([old(0), fresh, { ...fresh, id: 'flg_PWMIX9' }], 'start: /', false);
    expect(next).toContain('hx at new.tracker.example x2');
    expect(next).toContain('in hx at old0.tracker.example');
  });
});

test('findForeignData reports host, places and first party, and first party only with options', () => {
  const sha = hashEmail('pw-other.user@example.test').hex;
  const r = request({ url: `https://www.shop.example/c/${sha}/p` });
  const [bare] = findForeignData([r], [], identity);
  expect(bare).toMatchObject({ host: 'www.shop.example', places: ['the URL'], firstParty: false });
  const [scoped] = findForeignData([r], [], identity, [], { siteHost: 'www.shop.example' });
  expect(scoped!.firstParty).toBe(true);
});

describe('the event ID that the gateway plugin makes', () => {
  const HEX = hashEmail('pw-hex.user@example.test').hex;
  const FORM = `ob3_plugin-set_${HEX}`;
  const PIXEL = 'https://www.facebook.com/tr/';
  const GATEWAY = 'https://gateway.example/events';
  const FOREIGN = hashEmail('pw-other.user@example.test').hex;
  const MULTIPART = { 'content-type': 'multipart/form-data; boundary=XB' };
  const multipart = (fields: Record<string, string>) => `${Object.entries(fields).map(([k, v]) => `--XB\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('')}--XB--\r\n`;
  const BASE = 'id=100000000000001&ev=PageView';
  const gatewayBody = (eventId: string, extra: Record<string, unknown> = {}) => JSON.stringify({ 'fb.pixel_id': '100000000000001', event_name: 'PageView', event_id: eventId, ...extra });

  function scan(over: Partial<Request>, vendor?: string, id = 'req_A') {
    const r = request({ id: id as Request['id'], resourceType: 'image', ...over });
    const hits = decodeRequest(r, () => newId('hit'));
    if (vendor) for (const h of hits) h.vendor = vendor;
    return { r, hits, found: findForeignData([r], hits, identity) };
  }
  const cases = (value: string): { name: string; over: Partial<Request>; vendor: string; field: string }[] => [
    { name: 'query', over: { url: `${PIXEL}?${BASE}&eid=${value}` }, vendor: 'meta', field: 'eid' },
    { name: 'urlencoded body', over: { method: 'POST', url: PIXEL, postData: `${BASE}&eid=${value}` }, vendor: 'meta', field: 'eid' },
    { name: 'multipart body', over: { method: 'POST', url: PIXEL, headers: MULTIPART, postData: multipart({ id: '100000000000001', ev: 'PageView', eid: value }) }, vendor: 'meta', field: 'eid' },
    { name: 'gateway body', over: { method: 'POST', url: GATEWAY, headers: { 'content-type': 'application/json' }, postData: gatewayBody(value) }, vendor: 'meta-gateway', field: 'event_id' },
  ];
  const holds = (r: Request, text: string) => expect(`${r.url}\n${r.postData ?? ''}`).toContain(text);

  test.each(['lower', 'upper'])('the form in %s case gives no finding, in a request, in a stored-flag-free record and in a buildFlags-free scan', (letterCase) => {
    const value = letterCase === 'lower' ? FORM : FORM.toUpperCase();
    for (const c of cases(value)) {
      const { r, hits, found } = scan(c.over);
      holds(r, value);
      expect(hits.map((h) => h.vendor), c.name).toContain(c.vendor);
      expect(found, c.name).toEqual([]);
      const results = evaluate([r, ...hits], parseScenario('start: /'), { identity });
      expect(results.find((x) => x.expectation === 'builtin: possibleRealData')!.pass, c.name).toBe(true);
    }
  });

  test('a finding for another value in the request keeps the text it has with an ordinary event ID', () => {
    const others: Record<string, string> = { query: `hx=${FOREIGN}`, 'urlencoded body': `hx=${FOREIGN}`, 'multipart body': '', 'gateway body': '' };
    for (const c of cases(FORM)) {
      const withOther = { ...c.over };
      if (c.name === 'query') withOther.url = `${c.over.url}&${others[c.name]}`;
      else if (c.name === 'urlencoded body') withOther.postData = `${c.over.postData}&${others[c.name]}`;
      else if (c.name === 'multipart body') withOther.postData = multipart({ id: '100000000000001', ev: 'PageView', eid: FORM, hx: FOREIGN });
      else withOther.postData = gatewayBody(FORM, { hx: FOREIGN });
      const { r, found } = scan(withOther);
      holds(r, FORM);
      holds(r, FOREIGN);
      const plain = JSON.stringify(withOther).split(FORM).join('evt-1');
      const control = scan(JSON.parse(plain) as Partial<Request>);
      expect(found, c.name).toHaveLength(1);
      expect(found[0]!.places, c.name).toEqual(['hx']);
      expect(found[0]!.detail, c.name).toContain('carries 1 ');
      expect(found[0]!.detail).toBe(control.found[0]!.detail);
      expect(found[0]!.places).toEqual(control.found[0]!.places);
    }
  });

  test('the form with the hash in the same request: hex, the form again, and an email text', () => {
    const check = (over: Partial<Request>, places: string[], vendor = 'meta') => {
      const { r, hits, found } = scan(over);
      holds(r, FORM);
      expect(hits.map((h) => h.vendor)).toContain(vendor);
      expect(found).toHaveLength(1);
      expect(found[0]!.places).toEqual(places);
      expect(found[0]!.detail).toContain('carries 1 ');
      // Only the first copy: the event ID comes first in these requests.
      const control = scan(JSON.parse(JSON.stringify(over).replace(FORM, 'evt-1')) as Partial<Request>);
      expect(found[0]!.detail).toBe(control.found[0]!.detail);
    };
    check({ url: `${PIXEL}?${BASE}&eid=${FORM}&hx=${HEX}` }, ['hx']);
    check({ url: `${PIXEL}?${BASE}&eid=${FORM}&hx=${FORM}` }, ['hx']);
    check({ url: `${PIXEL}?${BASE}&eid=${FORM}&ud[em]=${FOREIGN}` }, ['hashedEmail']);
    check({ method: 'POST', url: GATEWAY, headers: { 'content-type': 'application/json' }, postData: gatewayBody(FORM, { hx: HEX }) }, ['hx'], 'meta-gateway');
    check({ method: 'POST', url: GATEWAY, headers: { 'content-type': 'application/json' }, postData: gatewayBody(FORM, { hx: FORM }) }, ['hx'], 'meta-gateway');
    const email = 'pw-other.user@example.test';
    const q = `${PIXEL}?${BASE}&eid=${FORM}&q=Order%20${email}`;
    holds(scan({ url: q }).r, email);
    check({ url: q }, ['q']);
    expect(scan({ url: q }).found[0]!.detail).toContain('carries 1 email value(s)');
  });

  test('the form still gives a finding for another vendor, a nested or misnamed field', () => {
    const expectOne = (over: Partial<Request>, vendor: string | undefined, hitVendor: string, field: string) => {
      const { r, hits, found } = scan(over, vendor);
      holds(r, FORM);
      expect(hits.map((h) => h.vendor)).toContain(hitVendor);
      expect(found, `${hitVendor} ${field}`).toHaveLength(1);
      expect(found[0]!.places).toEqual([field]);
    };
    const query = { url: `${PIXEL}?${BASE}&eid=${FORM}` };
    for (const v of ['tiktok', 'meta-sgtm', 'meta-capi']) expectOne(query, v, v, 'eid');
    const gw = { method: 'POST', url: GATEWAY, headers: { 'content-type': 'application/json' }, postData: gatewayBody(FORM) };
    for (const v of ['sgtm', 'meta-sgtm', 'meta-capi']) expectOne(gw, v, v, 'event_id');
    const nested = { ...gw, postData: JSON.stringify({ 'fb.pixel_id': '100000000000001', event_name: 'PageView', x: { event_id: FORM } }) };
    expectOne(nested, undefined, 'meta-gateway', 'x.event_id');
    expectOne({ url: `${PIXEL}?${BASE}&event_id=${FORM}` }, undefined, 'meta', 'event_id');
    expectOne({ ...gw, postData: JSON.stringify({ 'fb.pixel_id': '100000000000001', event_name: 'PageView', event_id: 'evt-1', eid: FORM }) }, undefined, 'meta-gateway', 'eid');
  });

  test('two requests with the form and the same hex under external_id both give a finding', () => {
    const mk = (id: string, eid: string) => scan({ url: `${PIXEL}?${BASE}&eid=${eid}&ud[external_id]=${HEX}` }, undefined, id);
    const pair = (eid: string) => [mk('req_A', eid), mk('req_B', eid)];
    const [a, b] = pair(FORM);
    for (const x of [a!, b!]) {
      holds(x.r, FORM);
      holds(x.r, `external_id]=${HEX}`);
      expect(x.hits.map((h) => h.vendor)).toContain('meta');
    }
    const found = findForeignData([a!.r, b!.r], [...a!.hits, ...b!.hits], identity);
    expect(found.map((f) => f.requestId).sort()).toEqual(['req_A', 'req_B']);
    for (const f of found) expect(f.places).toContain('external_id');
    const [ca, cb] = pair('evt-1');
    expect(findForeignData([ca!.r, cb!.r], [...ca!.hits, ...cb!.hits], identity)).toEqual([]);
  });

  test('a value that is not exactly the form still gives a finding', () => {
    for (const value of [HEX, `${FORM}x`, `x%20${FORM}`]) {
      const q = scan({ url: `${PIXEL}?${BASE}&eid=${value}` });
      expect(q.hits.find((h) => h.vendor === 'meta')!.params.eid).toBe(decodeURIComponent(value));
      expect(q.found, value).toHaveLength(1);
      expect(q.found[0]!.places).toEqual(['eid']);
      const g = scan({ method: 'POST', url: GATEWAY, headers: { 'content-type': 'application/json' }, postData: gatewayBody(decodeURIComponent(value)) });
      expect(g.hits.find((h) => h.vendor === 'meta-gateway')!.params.event_id).toBe(decodeURIComponent(value));
      expect(g.found, value).toHaveLength(1);
      expect(g.found[0]!.places).toEqual(['event_id']);
    }
  });

  test('on the accept demo record, the form passes and a bare hex in the same two places fails', async () => {
    const records = await readRun(fileURLToPath(new URL('../../../site/demo/accept.jsonl', import.meta.url)));
    const first = records.hits.find((h) => h.vendor === 'meta')!;
    const run = (value: string) => {
      const added = request({ id: first.requestId, url: `${PIXEL}?id=100000000000001&ev=PageView&eid=${value}`, stepId: first.stepId, resourceType: 'image' });
      const hit = { ...first, params: { ...first.params, eid: value } };
      const hits = records.hits.map((h) => (h === first ? hit : h));
      const flat = [records.run, ...records.steps, ...records.requests, added, ...hits, ...records.consentEpochs];
      expect(JSON.stringify(flat)).toContain(`eid=${value}`);
      return evaluate(flat as never, parseScenario('start: /'), { identity }).find((x) => x.expectation === 'builtin: possibleRealData')!;
    };
    expect(run(FORM).pass).toBe(true);
    expect(run(HEX).pass).toBe(false);
  });
});

describe('the place of a value inside an encoded query parameter', () => {
  const hash = (n: number) => hashEmail(`pw-inner-${n}@example.test`).hex;
  const b64 = (text: string) => Buffer.from(text).toString('base64');
  const GA = '/g/collect?v=2&tid=G-PWTEST0001&en=page_view';
  const loader = (inner: string, extra = '', id = 'req_A') => {
    const r = request({ id: id as Request['id'], url: `https://shop.example/path/pwloader?k1=${b64(inner)}${extra}`, resourceType: 'image' });
    expect(encodedQueryValues(r.url)[0]).toMatchObject({ name: 'k1', kind: 'path' });
    return r;
  };
  const direct = (n: number, id: string) => request({ id: id as Request['id'], url: `https://shop.example/g/collect?v=2&tid=G-PWTEST0001&en=page_view&uid=${hash(n)}`, resourceType: 'image' });
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  const run = { type: 'run', id: runId, site: 'https://shop.example', identity } as unknown as Run;
  const message = (records: unknown[]) => find(evaluate([run, ...records] as never, parseScenario('start: /'), { identity })).message;

  test('a hash in the inner field uid is named uid and not k1', () => {
    const r = loader(`${GA}&uid=${hash(1)}`);
    expect(Buffer.from(r.url.split('k1=')[1]!, 'base64').toString()).toContain(`uid=${hash(1)}`);
    const [f] = findForeignData([r], [], identity);
    expect(f!.places).toEqual(['uid']);
    expect(f!.detail).toContain('carries 1 hash value(s)');
    expect(f!.detail).toContain('in uid at shop.example');
    expect(f!.detail).not.toContain(hash(1));
    expect(f!.detail).not.toContain('/g/collect');
  });

  test('loader and direct requests group under uid, and a repeated hash gives no finding', () => {
    const many = [1, 2, 3, 4].map((n) => loader(`${GA}&uid=${hash(n)}`, '', `req_L${n}`));
    const records = [...many, ...[5, 6, 7, 8].map((n) => direct(n, `req_D${n}`))];
    const text = message(records);
    expect(text).toContain('uid at shop.example x8');
    expect(text).not.toContain('k1');
    const flags = findForeignData(records, [], identity).map((l) => ({
      type: 'flag', id: newId('flag'), runId, kind: 'possibleRealData', recordIds: l.evidence, detail: l.detail,
      realData: { host: l.host, places: l.places, firstParty: l.firstParty },
    }));
    expect(flags).toHaveLength(8);
    const stored = find(evaluate([run, ...records, ...flags] as never, parseScenario('start: /'), { identity })).message;
    expect(stored).toContain('uid at shop.example x8');
    expect(stored).not.toContain('k1');
    const same = [1, 2, 3, 4].map((n) => loader(`${GA}&uid=${hash(1)}`, '', `req_L${n}`));
    const sameDirect = [5, 6, 7, 8].map((n) => direct(1, `req_D${n}`));
    expect(find(evaluate([run, ...same, ...sameDirect] as never, parseScenario('start: /'), { identity })).pass).toBe(true);
  });

  test('a hash in an item of an encoded meta-sgtm payload is named by its JSON path', () => {
    const json = JSON.stringify({ event_name: 'view_content', event_id: 'evt-1', meta_data: { pixel_id: '100000000000001' }, items: [{ item_id: hash(1) }] });
    const r = request({ id: 'req_A' as Request['id'], url: `https://shop.example/path/s?a=${b64(json)}`, resourceType: 'image' });
    expect(decodeRequest(r, () => newId('hit')).map((h) => h.vendor)).toContain('meta-sgtm');
    expect(encodedQueryValues(r.url)[0]).toMatchObject({ name: 'a', kind: 'json' });
    expect(Buffer.from(r.url.split('a=')[1]!, 'base64').toString()).toContain(hash(1));
    const [f] = findForeignData([r], [], identity);
    expect(f!.places).toEqual(['items[].item_id']);
    expect(f!.detail).toContain('carries 1 hash value(s)');
    expect(f!.detail).not.toContain(hash(1));
  });

  test('a value in the path part keeps the outer key, and the inner field has its own name', () => {
    const [f] = findForeignData([loader(`/g/${hash(1)}/collect?v=2&uid=${hash(2)}`)], [], identity);
    expect(f!.places).toEqual(['k1', 'uid']);
    expect(f!.detail).toContain('carries 2 hash value(s)');
  });

  test('a plain field with the outer name keeps its place, and an unnamed inner pair keeps the outer key', () => {
    const r = loader(`${GA}&uid=${hash(1)}`, `&k1=${hash(1)}`);
    expect(findForeignData([r], [], identity)[0]!.places).toEqual(['k1', 'uid']);
    const [f] = findForeignData([loader(`${GA}&=${hash(1)}`)], [], identity);
    expect(f!.places).toEqual(['k1']);
  });

  test('a value-like inner name prints as (other)', () => {
    const [f] = findForeignData([loader(`${GA}&5551234567=${hash(1)}`)], [], identity);
    expect(f!.places).toEqual(['(other)']);
    expect(f!.detail).not.toContain('5551234567');
    expect(f!.detail).not.toContain(hash(1));
  });

  test('a value in an encoded and a plain parameter names both fields and counts once', () => {
    const [f] = findForeignData([loader(`${GA}&uid=${hash(1)}`, `&hx=${hash(1)}`)], [], identity);
    expect(f!.places).toEqual(['hx', 'uid']);
    expect(f!.detail).toContain('carries 1 hash value(s)');
  });

  test('the outer key stays when the decoded text is neither a path nor JSON', () => {
    const r = request({ id: 'req_A' as Request['id'], url: `https://shop.example/path/pwloader?k1=${b64(`uid=${hash(1)}`)}` });
    expect(encodedQueryValues(r.url)).toEqual([]);
    expect(findForeignData([r], [], identity)[0]!.places).toEqual(['k1']);
    expect(findForeignData([loader(`/g/${hash(1)}/collect?v=2`)], [], identity)[0]!.places).toEqual(['k1']);
  });

  test('a hit parameter name keeps its place over the inner field', () => {
    const r = loader(`${GA}&ep.hx=${hash(1)}`);
    const hits = decodeRequest(r, () => newId('hit'));
    expect(hits.find((h) => h.vendor === 'ga4')!.params.hx).toBe(hash(1));
    expect(findForeignData([r], hits, identity)[0]!.places).toEqual(['hx']);
  });

  test('the inner fields find nothing on their own', () => {
    const json = (o: unknown) => request({ id: 'req_A' as Request['id'], url: `https://shop.example/path/s?a=${b64(JSON.stringify(o))}`, resourceType: 'image' });
    const checked = (r: Request, text: string) => {
      expect(encodedQueryValues(r.url)[0]!.kind).toBe('json');
      expect(encodedQueryValues(r.url)[0]!.text).toContain(text);
      return findForeignData([r], [], identity);
    };
    expect(checked(json({ user: `u_${identity.email}` }), identity.email)).toEqual([]);
    expect(checked(json({ user: 'u_pw-other@example.test' }), 'pw-other@example.test')).toHaveLength(1);
    expect(checked(json({ note: '\t+15551234567' }), '\\t+15551234567')).toEqual([]);
    expect(checked(json({ note: ' +15551234567' }), ' +15551234567')).toHaveLength(1);
    const nl = checked(json({ note: '\npw-other@example.test' }), 'pw-other@example.test');
    expect(nl).toHaveLength(1);
    expect(nl[0]!.detail).toContain('carries 1 email value(s)');
    const own = loader(`${GA}&uid=${hashEmail(identity.email).hex}`);
    expect(findForeignData([own], [], identity)).toEqual([]);
    expect(findForeignData([loader(`${GA}&uid=${hash(1)}`)], [], identity)).toHaveLength(1);
  });

  test('on the accept demo record, the check passes and the added loader request gives uid at shop.example x1', async () => {
    const records = await readRun(fileURLToPath(new URL('../../../site/demo/accept.jsonl', import.meta.url)));
    const flat = [records.run, ...records.steps, ...records.requests, ...records.hits, ...records.consentEpochs];
    const check = (extra: Request[]) => find(evaluate([...flat, ...extra] as never, parseScenario('start: /'), { identity }));
    expect(check([]).pass).toBe(true);
    const added = check([loader(`${GA}&uid=${hash(1)}`)]);
    expect(added.pass).toBe(false);
    expect(added.message).toContain('uid at shop.example x1');
  });
});

describe('the build hash in an error report of Meta\'s library', () => {
  const HEX = createHash('sha256').update('pw-build-hash').digest('hex');
  const OTHER = hashEmail('pw-other.user@example.test').hex;
  const CONFIG = `https://connect.facebook.net/signals/config/100000000000001?v=2&hme=${HEX}`;
  const trace = (extra = '', name = 'hme') =>
    [`at load (${CONFIG.replace('hme', name)})`, `at run (${CONFIG.replace('hme', name)})`, extra].filter(Boolean).join('\n');
  const report = (s: string, over: Partial<Request> = {}, path = '//log/error', host = 'connect.facebook.net') =>
    request({ id: 'req_A', url: `https://${host}${path}?p=1&s=${s}`, resourceType: 'image', ...over });
  const once = (t: string) => encodeURIComponent(t);
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  const check = (r: Request) => find(evaluate([r] as never, parseScenario('start: /'), { identity }));

  test('is not counted, however often it repeats and however the equals sign is written', () => {
    const cases: [string, Request, string][] = [
      ['once, image', report(once(trace())), `hme%3D${HEX}`],
      ['once, fetch', report(once(trace()), { resourceType: 'fetch' }), `hme%3D${HEX}`],
      ['one slash', report(once(trace()), {}, '/log/error'), `hme%3D${HEX}`],
      ['twice', report(once(once(trace()))), `hme%253D${HEX}`],
      ['plain', report(trace().replace(/\n/g, '%0A')), `hme=${HEX}`],
    ];
    for (const [label, r, needle] of cases) {
      expect(r.url, label).toContain(needle);
      expect(findForeignData([r], [], identity), label).toEqual([]);
      expect(check(r).pass, label).toBe(true);
    }
  });

  test('on the accept demo record, the report passes', async () => {
    const records = await readRun(fileURLToPath(new URL('../../../site/demo/accept.jsonl', import.meta.url)));
    const flat = [records.run, ...records.steps, ...records.requests, ...records.hits, ...records.consentEpochs];
    const r = report(once(trace()));
    expect(r.url).toContain(`hme%3D${HEX}`);
    expect(find(evaluate([...flat, r] as never, parseScenario('start: /'), { identity })).pass).toBe(true);
  });

  test('other personal data in the same report is still reported, and only that is counted', () => {
    const cases: [string, string, string][] = [
      ['hash', `https://shop.example/p?tok=${OTHER}`, 'carries 1 hash value(s)'],
      ['email', 'https://shop.example/p?e=pw-other.user@example.test', 'carries 1 email value(s)'],
      ['phone', 'https://shop.example/p?ph=+15551234567', 'carries 1 phone value(s)'],
    ];
    for (const [label, added, detail] of cases) {
      const t = trace(`at page (${added})`);
      expect(decodeURIComponent(once(t)), label).toContain(`hme=${HEX}`);
      expect(decodeURIComponent(once(t)), label).toContain(added);
      const found = findForeignData([report(once(t))], [], identity);
      expect(found, label).toHaveLength(1);
      expect(found[0]!.places, label).toEqual(['s']);
      expect(found[0]!.detail, label).toContain(detail);
    }
  });

  test('is still reported on another host or path, under another name, in a body, and under a personal name', () => {
    const one = (r: Request, label: string) => {
      const found = findForeignData([r], [], identity);
      expect(found, label).toHaveLength(1);
      expect(found[0]!.places, label).toEqual(['s']);
    };
    const cases: [string, Request][] = [
      ['host shop.example', report(once(trace()), {}, '//log/error', 'shop.example')],
      ['host suffix', report(once(trace()), {}, '//log/error', 'connect.facebook.net.shop.example')],
      ['path other', report(once(trace()), {}, '/other')],
      ['path prefix', report(once(trace()), {}, '/x/log/error')],
      ['name hmx', report(once(trace('', 'hmx')))],
      ['name xhme', report(once(trace('', 'xhme')))],
      ['personal name', report(once(trace(`at page (https://shop.example/p?em=${HEX})`)))],
    ];
    for (const [label, r] of cases) {
      expect(decodeURIComponent(r.url), label).toContain(HEX);
      one(r, label);
    }
    const post = request({
      id: 'req_A', method: 'POST', url: 'https://connect.facebook.net//log/error?p=1&s=x', resourceType: 'fetch',
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, postData: `s=${once(trace())}`,
    });
    expect(post.postData).toContain(`hme%3D${HEX}`);
    one(post, 'body');
  });

  test('still counts when the tool decides which hashes are stable IDs', () => {
    const pixel = (id: `req_${string}`) => request({ id, url: `https://www.facebook.com/tr/?id=100000000000001&ev=PageView&ud[external_id]=${HEX}`, resourceType: 'image' });
    const a = pixel('req_A');
    const b = pixel('req_B');
    for (const r of [a, b]) expect(r.url).toContain(HEX);
    const hitsOf = (rs: Request[]) => rs.flatMap((r) => decodeRequest(r, () => newId('hit')));
    expect(findForeignData([a, b], hitsOf([a, b]), identity)).toEqual([]);
    const c = report(once(trace()), { id: 'req_C' });
    expect(c.url).toContain(`hme%3D${HEX}`);
    const found = findForeignData([a, b, c], hitsOf([a, b]), identity);
    expect(found.map((f) => f.requestId).sort()).toEqual(['req_A', 'req_B']);
    for (const f of found) expect(f.places).toEqual(['external_id']);
  });
});

describe('the build hash of Meta\'s config URL as a whole value', () => {
  const HEX = createHash('sha256').update('pw-build-hash').digest('hex');
  const OTHER = hashEmail('pw-other.user@example.test').hex;
  const configUrl = (hme = HEX, host = 'connect.facebook.net', path = '/signals/config/100000000000001', name = 'hme') =>
    `https://${host}${path}?v=2.9.451&r=stable&domain=localhost&${name}=${hme}`;
  const CONFIG = configUrl();
  // A plain form or query value cannot hold a second parameter, so its config URL has only hme.
  const PLAIN = `https://connect.facebook.net/signals/config/100000000000001?hme=${HEX}`;
  const once = (t: string) => encodeURIComponent(t);
  const JSON_TYPE = { 'content-type': 'application/json' };
  const FORM_TYPE = { 'content-type': 'application/x-www-form-urlencoded' };
  const post = (postData: string, headers: Record<string, string> = JSON_TYPE) =>
    request({ id: 'req_A', method: 'POST', url: 'http://localhost:3000/api/event/collect', resourceType: 'fetch', headers, postData });
  const telemetry = (url: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      schema_id: 'storefront_observer_events/1.1',
      payload: { listener_registrations: [JSON.stringify({ source: { script_url: url } })], ...extra },
    });
  const multipart = (fields: Record<string, string>) =>
    `${Object.entries(fields).map(([k, v]) => `--XB\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('')}--XB--\r\n`;
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;
  const passes = (r: Request) => find(evaluate([r] as never, parseScenario('start: /'), { identity })).pass;
  const places = (r: Request) => findForeignData([r], [], identity).flatMap((f) => f.places);

  test('is not counted when the URL is a whole value, however it is carried', () => {
    const cases: [string, Request, string][] = [
      ['the body of the issue', post(telemetry(CONFIG)), HEX],
      ['a plain JSON field', post(JSON.stringify({ script_url: CONFIG })), HEX],
      ['a JSON field with escaped slashes', post(`{"script_url":"${CONFIG.replace(/\//g, '\\/')}"}`), '\\/'],
      ['a plain form field', post(`a=1&script_url=${PLAIN}`, FORM_TYPE), `hme=${HEX}`],
      ['a multipart text field', post(multipart({ script_url: CONFIG }), { 'content-type': 'multipart/form-data; boundary=XB' }), HEX],
      ['a whole query value', request({ id: 'req_A', url: `https://px.example/c?u=${PLAIN}&k=1`, resourceType: 'image' }), `hme=${HEX}`],
      ['the URL of a fetch request', request({ id: 'req_A', url: CONFIG, resourceType: 'fetch' }), `hme=${HEX}`],
      ['a mixed-case host', request({ id: 'req_A', url: configUrl(HEX, 'Connect.Facebook.NET'), resourceType: 'image' }), `hme=${HEX}`],
    ];
    for (const [label, r, needle] of cases) {
      expect(`${r.url}${r.postData ?? ''}`, label).toContain(needle);
      expect(findForeignData([r], [], identity), label).toEqual([]);
      expect(passes(r), label).toBe(true);
    }
  });

  test('another hash in the same body is the only finding', () => {
    const r = post(telemetry(CONFIG, { email_hash: HEX }));
    const found = findForeignData([r], [], identity);
    expect(found).toHaveLength(1);
    expect(found[0]!.places).toEqual(['payload.email_hash']);
    expect(found[0]!.detail).toContain('carries 1 hash value(s)');
  });

  test('a hash under another name on the config URL, or on another host, path or name, is still reported', () => {
    const cases: [string, string, string[]][] = [
      ['another name on the URL', `${CONFIG}&em=${OTHER}`, ['payload.listener_registrations[]']],
      ['host suffix', configUrl(HEX, 'connect.facebook.net.shop.example'), ['payload.listener_registrations[]']],
      ['other path', configUrl(HEX, 'connect.facebook.net', '/signals/other/100000000000001'), ['payload.listener_registrations[]']],
      ['name xhme', configUrl(HEX, 'connect.facebook.net', '/signals/config/100000000000001', 'xhme'), ['payload.listener_registrations[]']],
      ['name hmx', configUrl(HEX, 'connect.facebook.net', '/signals/config/100000000000001', 'hmx'), ['payload.listener_registrations[]']],
      ['inside a stack trace', `at load (${CONFIG}:1:2)`, ['payload.listener_registrations[]']],
      ['followed by prose', `${CONFIG} was loaded`, ['payload.listener_registrations[]']],
      ['prose in a later parameter', `${CONFIG}&note=see this`, ['payload.listener_registrations[]']],
      ['a position suffix with no space', `${CONFIG}:1:2`, ['payload.listener_registrations[]']],
    ];
    for (const [label, url, expected] of cases) {
      const r = post(telemetry(url));
      expect(r.postData, label).toMatch(/[0-9a-f]{64}/);
      expect(places(r), label).toEqual(expected);
      expect(passes(r), label).toBe(false);
    }
  });

  test('in a nested JSON string only the config URL hash goes, and the same hash in a sibling field is found', () => {
    const body = (url: string) =>
      post(JSON.stringify({ payload: { listener_registrations: [JSON.stringify({ source: JSON.stringify({ script_url: url }) })], email_hash: HEX } }));
    expect(places(body(CONFIG))).toEqual(['payload.email_hash']);
    expect(places(body(configUrl(HEX, 'connect.facebook.net.shop.example'))).sort()).toEqual(['payload.email_hash', 'payload.listener_registrations[]']);
  });

  test('only the hme hash is blanked: the same hash under another name, in a key, or in a copied URL stays', () => {
    const base = 'https://connect.facebook.net/signals/config/100000000000001';
    const leading = `${base}?hme=${HEX}&v=2`;
    expect(places(post(telemetry(leading)))).toEqual([]);
    const cases: [string, Request][] = [
      ['same hash under em', post(telemetry(`${base}?hme=${HEX}&em=${HEX}`))],
      ['hash in a copied URL value', post(telemetry(`${base}?v=1&u=${once(`https://x.example/p?hme=${HEX}`)}`))],
      ['a key', post(JSON.stringify({ [CONFIG]: 1 }))],
      ['a file part', post(`--XB\r\nContent-Disposition: form-data; name="f"; filename="a.txt"\r\n\r\n${CONFIG}\r\n--XB--\r\n`, { 'content-type': 'multipart/form-data; boundary=XB' })],
    ];
    for (const [label, r] of cases) {
      expect(r.postData, label).toContain(HEX);
      expect(places(r), label).toHaveLength(1);
    }
  });

  test('a root JSON string and JSON nested more than four times are read as whole values', () => {
    let nested = JSON.stringify({ script_url: CONFIG });
    for (let i = 0; i < 6; i++) nested = JSON.stringify({ inner: nested });
    for (const [label, body] of [['root string', JSON.stringify(CONFIG)], ['six layers', nested]] as const) {
      const r = post(body);
      expect(r.postData, label).toContain(HEX);
      expect(places(r), label).toEqual([]);
    }
  });

  test('blanking keeps the length of the body, so the binary check reads what it read before', () => {
    // Near the 10% share of control or replacement characters: a body 64 characters shorter would read as binary and hide the other hash.
    const controls = 40;
    const padded = (head: string, pad: string, tail = '') => head + pad.repeat(controls) + 'x'.repeat(10 * controls + 64 - head.length - controls - tail.length) + tail;
    const form = post(padded(`u=${PLAIN}&e=${OTHER}&p=`, '\u0001'), FORM_TYPE);
    const jsonHead = `{"u":"${PLAIN.replace(/\//g, '\\/')}","e":"${OTHER}","p":"${'\ufffd'.repeat(controls)}`;
    const json = post(`${jsonHead}${'x'.repeat(10 * controls + 64 - jsonHead.length - 2)}"}`);
    for (const [label, r] of [['form', form], ['json with escaped slashes', json]] as const) {
      expect(r.postData!.length, label).toBe(10 * controls + 64);
      expect(places(r), label).toEqual(['e']);
    }
  });

  test('an uppercase hex hash on a plain config URL is blanked', () => {
    const upper = `https://connect.facebook.net/signals/config/100000000000001?hme=${HEX.toUpperCase()}`;
    expect(HEX.toUpperCase()).not.toBe(HEX);
    expect(places(post(telemetry(upper)))).toEqual([]);
  });

  test('only a form body is read as form fields, whatever the case of its header name', () => {
    const body = `note=${PLAIN}`;
    expect(places(post(body, { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }))).toEqual([]);
    expect(places(post(body, FORM_TYPE))).toEqual([]);
    for (const [label, headers] of [['no header', {}], ['text/plain', { 'content-type': 'text/plain' }], ['Text/Plain', { 'Content-Type': 'Text/Plain' }], ['xml', { 'content-type': 'application/xml' }]] as const) {
      expect(places(post(body, headers)), label).toHaveLength(1);
    }
    expect(places(post(`loaded script=${PLAIN}`, FORM_TYPE))).toHaveLength(1);
  });

  test('a config URL encoded twice, or inside a JSON string, keeps the 0.14.0 result', () => {
    const cases: [string, Request, string][] = [
      ['form field, twice', post(`script_url=${once(once(CONFIG))}`, FORM_TYPE), `hme%253D${HEX}`],
      ['query value, twice', request({ id: 'req_A', url: `https://px.example/c?u=${once(once(CONFIG))}`, resourceType: 'image' }), `hme%253D${HEX}`],
      ['JSON string, once', post(JSON.stringify({ u: once(CONFIG) })), `hme%3D${HEX}`],
    ];
    for (const [label, r, needle] of cases) {
      expect(`${r.url}${r.postData ?? ''}`, label).toContain(needle);
      expect(places(r), label).toHaveLength(1);
      expect(passes(r), label).toBe(false);
    }
  });

  test('still counts when the tool decides which hashes are stable IDs, also for a whole config URL', () => {
    const pixel = (id: `req_${string}`) => request({ id, url: `https://www.facebook.com/tr/?id=100000000000001&ev=PageView&ud[external_id]=${HEX}`, resourceType: 'image' });
    const a = pixel('req_A');
    const b = pixel('req_B');
    const hitsOf = (rs: Request[]) => rs.flatMap((r) => decodeRequest(r, () => newId('hit')));
    expect(findForeignData([a, b], hitsOf([a, b]), identity)).toEqual([]);
    // The third carrier is a config URL that is blanked, but the stable count reads it before the blanking, as on 0.14.0.
    const c = post(telemetry(CONFIG));
    c.id = 'req_C';
    expect(c.postData).toContain(HEX);
    const found = findForeignData([a, b, c], hitsOf([a, b]), identity);
    expect(found.map((f) => f.requestId).sort()).toEqual(['req_A', 'req_B']);
    for (const f of found) expect(f.places).toEqual(['external_id']);
  });

  test('a hash that the JSON writes with an escape stays as it was', () => {
    const escaped = `${PLAIN.slice(0, -64)}\\u00${HEX.charCodeAt(0).toString(16)}${HEX.slice(1)}`;
    const r = post(`{"u":"${escaped}"}`);
    expect(r.postData).toContain('\\u00');
    expect(places(r)).toHaveLength(1);
  });

  test('a longer hex run after hme behaves as on 0.14.0', () => {
    const longer = `${HEX}0`;
    expect(longer).toHaveLength(65);
    const r = post(telemetry(configUrl(longer)));
    expect(r.postData).toContain(longer);
    const withExtra = post(telemetry(configUrl(longer), { email_hash: OTHER }));
    expect(places(withExtra)).toEqual(['payload.email_hash']);
    expect(places(r)).toEqual([]);
  });
});

describe('the three gaps in the build-hash rules (E151)', () => {
  const HEX = createHash('sha256').update('pw-gap-hash').digest('hex');
  const OTHER = hashEmail('pw-other.user@example.test').hex;
  const CONFIG = `https://connect.facebook.net/signals/config/100000000000001?v=2.9.451&r=stable&hme=${HEX}`;
  const PLAIN = `https://connect.facebook.net/signals/config/100000000000001?hme=${HEX}`;
  const FORM_TYPE = { 'content-type': 'application/x-www-form-urlencoded' };
  const post = (postData: string, headers: Record<string, string> = {}) =>
    request({ id: 'req_A', method: 'POST', url: 'http://localhost:3000/api/event/collect', resourceType: 'fetch', headers, postData });
  const places = (r: Request) => findForeignData([r], [], identity).flatMap((f) => f.places);
  const folder = (hex: string, file = 'loader.js') => `https://cdn.shop.example/extensions/01a29720-a400-75e9-a032-476b8dacbf5c/test-app-426-${hex}/assets/${file}`;
  const prefetch = (url: string, over: Partial<Request> = {}) =>
    request({ id: 'req_A', url, resourceType: 'other', headers: { 'sec-purpose': 'prefetch' }, ...over });

  describe('newline-separated JSON', () => {
    test('is blanked line by line, and the lines keep their separators', () => {
      const lines = [JSON.stringify({ script_url: CONFIG }), JSON.stringify({ nested: JSON.stringify({ script_url: PLAIN }) })];
      for (const sep of ['\n', '\r\n']) {
        const r = post(lines.join(sep) + sep);
        expect(r.postData!.match(new RegExp(HEX, 'g'))).toHaveLength(2);
        expect(places(r), JSON.stringify(sep)).toEqual([]);
      }
    });

    test('a line with another hash, or a body with one line that does not parse, is still reported', () => {
      const good = JSON.stringify({ script_url: CONFIG });
      const cases: [string, string, string[]][] = [
        ['another hash in a line', [good, JSON.stringify({ email_hash: OTHER })].join('\n'), ['email_hash']],
        ['a line that does not parse', [good, '{"script_url": '].join('\n'), ['script_url']],
        ['a blank line between', [good, '', good].join('\n'), ['script_url']],
        ['two trailing line breaks', `${good}\n${good}\n\n`, ['script_url']],
        ['pretty-printed with a prose line', `{\n  "script_url": "${CONFIG} was loaded"\n}`, ['script_url']],
      ];
      for (const [label, body, expected] of cases) {
        expect(body, label).toMatch(/[0-9a-f]{64}/);
        expect(places(post(body)), label).toEqual(expected);
      }
    });

    test('a batch that starts with a scalar line is blanked too, and one terminal line break is allowed', () => {
      const r = post(`1\n${JSON.stringify({ script_url: CONFIG })}\n`);
      expect(r.postData!.match(new RegExp(HEX, 'g'))).toHaveLength(1);
      expect(places(r)).toEqual([]);
    });

    test('a pretty-printed single document still takes the single-document path', () => {
      const r = post(JSON.stringify({ script_url: CONFIG }, null, 2));
      expect(r.postData).toContain('\n');
      expect(places(r)).toEqual([]);
    });
  });

  describe('a prefetch of a script, stylesheet or font', () => {
    test('is read by file-name and folder rules only, for each listed file type', () => {
      for (const file of ['loader.js', 'loader.mjs', 'site.css', 'a.woff', 'a.woff2', 'a.ttf', 'a.otf', 'LOADER.JS']) {
        const r = prefetch(folder(HEX, file));
        expect(r.url, file).toContain(HEX);
        expect(realDataPasses(r), file).toBe(true);
      }
    });

    test('a prefetch of another file type, a fetch of the folder, a request without sec-purpose, or a query hash is still reported', () => {
      const cases: [string, Request, string[]][] = [
        ['another file type', prefetch(folder(HEX, 'page.html')), ['the URL']],
        ['no file name', prefetch(folder(HEX, '')), ['the URL']],
        ['no sec-purpose', request({ id: 'req_A', url: folder(HEX), resourceType: 'other' }), ['the URL']],
        ['another sec-purpose', prefetch(folder(HEX), { headers: { 'sec-purpose': 'prerender' } }), ['the URL']],
        ['a POST', prefetch(folder(HEX), { method: 'POST' }), ['the URL']],
        ['fetch', request({ id: 'req_A', url: folder(HEX), resourceType: 'fetch', headers: { 'sec-purpose': 'prefetch' } }), ['the URL']],
        ['a hash in the query', prefetch(`${folder(HEX)}?uid=${OTHER}`), ['uid']],
      ];
      for (const [label, r, expected] of cases) {
        expect(r.url, label).toContain(label === 'a hash in the query' ? OTHER : HEX);
        expect(places(r), label).toEqual(expected);
        expect(realDataPasses(r), label).toBe(false);
      }
    });

    test('does not change which digests are stable: a prefetched file named by a digest does not hide the digest sent twice as uid', () => {
      const named = prefetch(`https://cdn.shop.example/assets/app-${HEX}.js`);
      const sent = (id: `req_${string}`) => request({ id, url: `https://shop.example.com/api/track?uid=${HEX}`, resourceType: 'fetch' });
      expect(findForeignData([named, sent('req_a'), sent('req_b')], [], identity).flatMap((f) => f.places)).toEqual(['uid', 'uid']);
    });

    test('does not change which digests are stable: the folder value sent twice as uid is found twice after a prefetch', () => {
      const sent = (id: `req_${string}`) => request({ id, url: `https://shop.example.com/api/track?uid=${HEX}`, resourceType: 'fetch' });
      const found = findForeignData([prefetch(folder(HEX)), sent('req_a'), sent('req_b')], [], identity);
      expect(found.flatMap((f) => f.places)).toEqual(['uid', 'uid']);
    });

    test('the header name is read in any letter case', () => {
      expect(realDataPasses(prefetch(folder(HEX), { headers: { 'Sec-Purpose': 'prefetch;anonymous-client-ip' } }))).toBe(true);
    });
  });

  describe('a config URL encoded once', () => {
    const once = (t: string) => new URLSearchParams({ u: t }).toString().slice(2);
    const query = (v: string) => request({ id: 'req_A', url: `https://px.example/c?u=${v}&k=1`, resourceType: 'image' });

    test('in a query value or a form field passes, as URLSearchParams writes it', () => {
      for (const url of [CONFIG, PLAIN]) {
        const cases: [string, Request][] = [
          ['query', query(once(url))],
          ['form', post(`a=1&script_url=${once(url)}&b=2`, FORM_TYPE)],
          ['lowercase percent codes', query(once(url).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()))],
        ];
        for (const [label, r] of cases) {
          expect(`${r.url}${r.postData ?? ''}`.toLowerCase(), label).toContain(`hme%3d${HEX}`);
          expect(places(r), label).toEqual([]);
          expect(realDataPasses(r), label).toBe(true);
        }
      }
    });

    test('blanks only the hme hash, so another hash in the same decoded URL is the finding', () => {
      const r = query(once(`${CONFIG}&em=${OTHER}`));
      expect(r.url.match(/[0-9a-f]{64}/g)).toHaveLength(2);
      expect(places(r)).toEqual(['u']);
    });

    test('an already plain config URL, a "?hme" inside another parameter and an uppercase HME name are not decoded into a pass', () => {
      const cases: [string, Request, string[]][] = [
        ['plain value with escaped prose', query(`${CONFIG}%26note%3Dsee%20this`), ['hme']],
        ['plain value with an escaped hme field', query(`${PLAIN.replace(`?hme=${HEX}`, '?a=1')}%26hme%3D${HEX}`), ['u']],
        ['a form space in the encoded URL', query(once(CONFIG).replace('2.9.451', '2.9+451')), ['u']],
        ['?hme inside another parameter', query(once(PLAIN.replace('?hme', '?a=b?hme'))), ['u']],
        ['uppercase HME', query(once(CONFIG.replace('&hme=', '&HME='))), ['u']],
      ];
      for (const [label, r, expected] of cases) {
        expect(r.url, label).toMatch(/[0-9a-f]{64}/);
        expect(places(r), label).toEqual(expected);
      }
    });

    test('a value encoded twice, in longer text, on another host, or under another name is still reported', () => {
      const cases: [string, Request, string][] = [
        ['twice', query(once(once(CONFIG))), HEX],
        ['longer text', query(once(`at load (${CONFIG}:1:2)`)), HEX],
        ['prose after', query(once(`${CONFIG} was loaded`)), HEX],
        ['another host', query(once(CONFIG.replace('connect.facebook.net', 'connect.facebook.net.shop.example'))), HEX],
        ['another name', query(once(CONFIG.replace('hme=', 'xhme='))), HEX],
        ['not decodable', query(`${once(CONFIG)}%ZZ`), HEX],
        ['a JSON string', post(JSON.stringify({ u: once(CONFIG) })), HEX],
        ['a multi-line form', post(`a=${once(CONFIG)}\nb=1`, FORM_TYPE), HEX],
      ];
      for (const [label, r, hex] of cases) {
        expect(`${r.url}${r.postData ?? ''}`, label).toContain(hex);
        expect(places(r), label).toEqual([label === 'a multi-line form' ? 'a' : 'u']);
      }
    });
  });
});

describe('possibleRealData exceptions', () => {
  const today = new Date('2026-12-22T10:00:00Z');
  const foreign = Buffer.from('{"em":"someone.else@example.com"}').toString('base64');
  const known = hit({}, { url: 'https://shop.example.com/api/known', postData: foreign });
  const other = hit({}, { url: 'https://shop.example.com/api/other', postData: foreign });
  const records = [known.hit, known.req, other.hit, other.req];
  const scenario = (until: string, rest = 'host: shop.example.com, path: /api/known') =>
    parseScenario(`start: /\noptions:\n  exceptions:\n    - { check: possibleRealData, ${rest}, reason: the landing URL is echoed, until: "${until}" }\n`, [], { today });
  const find = (rs: ReturnType<typeof evaluate>) => rs.find((r) => r.expectation === 'builtin: possibleRealData')!;

  test('an exception for one path leaves the other finding in the check and reports one warning (X150-1)', () => {
    const report: ExceptionReport[] = [];
    const results = evaluate(records, scenario('2027-01-31'), { identity, today, exceptionReport: report });
    expect(find(results).pass).toBe(false);
    expect(find(results).evidence).toEqual([other.req.id, other.hit.id]);
    const warns = results.filter((r) => r.note === 'exception');
    expect(warns).toHaveLength(1);
    expect(warns[0]!.expectation).toBe('builtin: possibleRealData');
    expect(warns[0]).toMatchObject({ pass: false, severity: 'warn', evidence: [known.req.id, known.hit.id] });
    expect(warns[0]!.message).toBe('Exception for shop.example.com/api/known in force until 2027-01-31 (the landing URL is echoed) left 1 possibleRealData finding out of the check.');
    expect(report).toEqual([{ check: 'possibleRealData', host: 'shop.example.com', path: '/api/known', reason: 'the landing URL is echoed', until: '2027-01-31', source: 'scenario', matches: 1, expired: false }]);
  });

  test('with the other finding gone the check passes and the warning stays (X150-2)', () => {
    const results = evaluate([known.hit, known.req], scenario('2027-01-31'), { identity, today });
    expect(find(results).pass).toBe(true);
    expect(results.filter((r) => r.note === 'exception')).toHaveLength(1);
  });

  test('a host wildcard and a path glob match, and no path means every path', () => {
    const wild = evaluate(records, scenario('2027-01-31', 'host: "*.example.com", path: /api/*'), { identity, today });
    expect(find(wild).pass).toBe(true);
    expect(wild.find((r) => r.note === 'exception')!.message).toContain('left 2 possibleRealData findings');
    expect(find(evaluate(records, scenario('2027-01-31', 'host: shop.example.com'), { identity, today })).pass).toBe(true);
  });

  test('another host or path does not match, and an unused exception adds no result', () => {
    for (const rest of ['host: cdn.example.com', 'host: shop.example.com, path: /api']) {
      const results = evaluate(records, scenario('2027-01-31', rest), { identity, today });
      expect(find(results).evidence).toEqual([known.req.id, known.hit.id, other.req.id, other.hit.id]);
      expect(results.filter((r) => r.note === 'exception')).toHaveLength(0);
    }
  });

  test('an exception applies through its until day and not after (X150-3)', () => {
    const report: ExceptionReport[] = [];
    expect(find(evaluate(records, scenario('2026-12-22', 'host: shop.example.com'), { identity, today })).pass).toBe(true);
    const results = evaluate(records, scenario('2026-12-21', 'host: shop.example.com'), { identity, today, exceptionReport: report });
    expect(find(results).pass).toBe(false);
    expect(results.filter((r) => r.note === 'exception')).toHaveLength(0);
    expect(report[0]).toMatchObject({ matches: 0, expired: true });
  });

  test('every matching exception counts a finding, and the check loses it once', () => {
    const both = parseScenario(
      'start: /\noptions:\n  exceptions:\n    - { check: possibleRealData, host: "*.example.com", reason: broad, until: "2027-01-31" }\n    - { check: possibleRealData, host: shop.example.com, path: /api/known, reason: narrow, until: "2027-01-31" }\n',
      [],
      { today },
    );
    const report: ExceptionReport[] = [];
    const results = evaluate(records, both, { identity, today, exceptionReport: report });
    expect(find(results).pass).toBe(true);
    expect(report.map((r) => r.matches)).toEqual([2, 1]);
    expect(results.filter((r) => r.note === 'exception')).toHaveLength(2);
  });

  test('the run date is the day the recording started unless a clock is given', () => {
    const run = { type: 'run', id: runId, startedAt: Date.parse('2027-01-31T23:59:00Z'), networkMode: 'stub', site: 'https://shop.example.com' } as unknown as Run;
    const edge = scenario('2027-01-31', 'host: shop.example.com');
    // Started on the until day: the exception holds. Started the next day: it does not.
    expect(find(evaluate([run, ...records], edge, { identity })).pass).toBe(true);
    const later = { ...run, startedAt: Date.parse('2027-02-01T00:01:00Z') } as Run;
    expect(find(evaluate([later, ...records], edge, { identity })).pass).toBe(false);
    // An injected clock wins over the recorded start.
    expect(find(evaluate([later, ...records], edge, { identity, today: new Date('2027-01-31T12:00:00Z') })).pass).toBe(true);
    expect(find(evaluate([run, ...records], edge, { identity, today: new Date('2027-02-01T12:00:00Z') })).pass).toBe(false);
  });

  test('output holds no value-like text from the host, path or reason', () => {
    const phone = '4155550123';
    const valued = parseScenario(
      `start: /\noptions:\n  exceptions:\n    - { check: possibleRealData, host: "*.example.com", path: "/api/*", reason: "call ${phone} or someone.else@example.com", until: "2027-01-31" }\n    - { check: possibleRealData, host: "*.example.com", path: "/web-pixels@0.0.0-fixture/sandbox/modern/someone.else@example.com", reason: "hash ${'a'.repeat(64)} sent", until: "2027-01-31" }\n`,
      [],
      { today },
    );
    const report: ExceptionReport[] = [];
    const results = evaluate(records, valued, { identity, today, exceptionReport: report });
    // Only the fields built from the exception are read: record IDs are random and say nothing about masking.
    expect(results.filter((r) => r.note === 'exception').map((r) => r.message)).toEqual([
      'Exception for *.example.com/api/* in force until 2027-01-31 ((other)) left 2 possibleRealData findings out of the check.',
    ]);
    expect(report).toEqual([
      { check: 'possibleRealData', host: '*.example.com', path: '/api/*', reason: '(other)', until: '2027-01-31', source: 'scenario', matches: 2, expired: false },
      { check: 'possibleRealData', host: '*.example.com', path: '(other)', reason: '(other)', until: '2027-01-31', source: 'scenario', matches: 0, expired: false },
    ]);
  });

  test.each(['call 415 555 0123 today', 'call 415-555-0123 today', 'call +45 12 34 56 78', 'call (415) 555 0123 now', 'mail someone.else @example.com', 'mail someone.else@ example.com', 'mail someone .else@example.com'])('a value written across words in the reason prints the whole reason as (other): %s', (reason) => {
    const spaced = parseScenario(`start: /\noptions:\n  exceptions:\n    - { check: possibleRealData, host: shop.example.com, reason: "${reason}", until: "2027-01-31" }\n`, [], { today });
    const report: ExceptionReport[] = [];
    const results = evaluate(records, spaced, { identity, today, exceptionReport: report });
    expect(results.filter((r) => r.note === 'exception').map((r) => r.message)).toEqual([
      'Exception for shop.example.com in force until 2027-01-31 ((other)) left 2 possibleRealData findings out of the check.',
    ]);
    expect(report[0]!.reason).toBe('(other)');
  });

  test('without exceptions the check is as before', () => {
    const results = evaluate(records, parseScenario('start: /'), { identity });
    expect(find(results).message).toContain('found 2');
    expect(results.some((r) => r.note === 'exception')).toBe(false);
  });
});
