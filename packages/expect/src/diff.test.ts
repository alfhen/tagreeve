import { newId, type ConsentEpoch, type Flag, type Hit, type Request, type RunRecords, type Step } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import type { DataLayerEvent } from '@tagreeve/core';
import type { PushGroup } from './push-shape.ts';
import { parseEventMap, type EventMap } from './event-map.ts';
import { diffPushes, diffRuns, diffShapes, hitShape, kindsMerged, neighbourEpochs, pairNames, pushGroups, shownPage, type ShapeKey, type ShapeTuple } from './diff.ts';

const state = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied' } as const;
const consent = { ...state, raw: { gcs: 'G100' } };

function makeRun(version: number | null = 1): RunRecords {
  const runId = newId('run');
  return {
    run: {
      type: 'run', id: runId, recordSchemaVersion: version ?? undefined, scenario: 's', site: 'http://localhost:3000', startedAt: 0,
      pingwrightVersion: '0.2.0', browser: { name: 'chromium', version: '1' }, networkMode: 'stub', gtmOverride: null,
      containerVersions: {}, identity: null,
    },
    steps: [], requests: [], responses: [], hits: [], dataLayerEvents: [], tagReports: [],
    consentEpochs: [epoch(runId, 'undecided', 0)], checkpoints: [], results: [], flags: [], collectorReports: [], invalidReports: [],
  };
}

function epoch(runId: string, label: ConsentEpoch['label'], startT: number): ConsentEpoch {
  return { type: 'consentEpoch', id: newId('consentEpoch'), runId: runId as ConsentEpoch['runId'], startT, endT: null, source: 'test', label, state };
}

function addHit(run: RunRecords, over: Partial<Hit> = {}, host = 'www.google-analytics.com'): Hit {
  const req: Request = {
    type: 'request', id: newId('request'), runId: run.run.id, stepId: over.stepId ?? null, t: over.t ?? 0, method: 'GET',
    url: `https://${host}/g/collect`, resourceType: 'image', frameUrl: null, initiator: null, headers: {}, postData: null,
    outcome: 'stubbed',
  };
  const hit: Hit = {
    type: 'hit', id: newId('hit'), runId: run.run.id, stepId: null, requestId: req.id, t: 0, vendor: 'ga4',
    event: 'page_view', consent, ids: {}, page: 'http://localhost:3000/', transport: 'GET', params: {}, ...over,
  };
  run.requests.push(req);
  run.hits.push(hit);
  return hit;
}

function addFlag(run: RunRecords, hit: Hit, kind: string): void {
  const flag: Flag = { type: 'flag', id: newId('flag'), runId: run.run.id, kind, recordIds: [hit.requestId], detail: '' };
  run.flags.push(flag);
}

test('identical runs have no differences', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a);
  addHit(b);
  expect(diffRuns(a, b)).toEqual({ warnings: [], added: [], removed: [], changed: [], countMismatches: [], flags: [] });
});

test('reports an added and a removed hit', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { vendor: 'meta', event: 'PageView' });
  addHit(b, { vendor: 'ga4', event: 'purchase' });
  const d = diffRuns(a, b);
  expect(d.removed.map((h) => h.key.vendor)).toEqual(['meta']);
  expect(d.added.map((h) => h.key.event)).toEqual(['purchase']);
  expect(d.changed).toEqual([]);
});

test('reports gcs, gcd and normalised consent changes on a paired hit', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { consent: { ...consent, raw: { gcs: 'G100', gcd: '13p3p3p3p5' } } });
  addHit(b, {
    consent: { ...consent, analytics: 'granted', raw: { gcs: 'G101', gcd: '13t3t3t3t5' } },
  });
  const [change] = diffRuns(a, b).changed;
  expect(change!.consent).toEqual([
    { field: 'analytics', a: 'denied', b: 'granted' },
    { field: 'gcs', a: 'G100', b: 'G101' },
    { field: 'gcd', a: '13p3p3p3p5', b: '13t3t3t3t5' },
  ]);
});

test('reports ID presence changes, including hashes', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { ids: { client_id: true, hashes: { em: { present: false, matchesIdentity: null } } } });
  addHit(b, { ids: { client_id: true, user_id: true, hashes: { em: { present: true, matchesIdentity: true } } } });
  const [change] = diffRuns(a, b).changed;
  expect(change!.ids).toEqual([
    { field: 'hashes.em', a: 'absent', b: 'present' },
    { field: 'user_id', a: 'absent', b: 'present' },
  ]);
});

test('reports a key whose counts differ and pairs in time order', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { t: 10 });
  addHit(b, { t: 5 });
  const late = addHit(b, { t: 20, ids: { user_id: true } });
  const d = diffRuns(a, b);
  expect(d.countMismatches).toEqual([{ key: expect.objectContaining({ vendor: 'ga4' }), a: 1, b: 2 }]);
  expect(d.added.map((h) => h.hitId)).toEqual([late.id]);
  expect(d.changed).toEqual([]);
});

function addStep(run: RunRecords, label: string, index = 0): Step {
  const s: Step = { type: 'step', id: newId('step'), runId: run.run.id, index, label, startedAt: 0, endedAt: null };
  run.steps.push(s);
  return s;
}

test('pairs a hit that lands in a different step in each run', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { stepId: addStep(a, 'start').id, t: 2000 });
  addHit(b, { stepId: addStep(b, 'consent-1').id, t: 4000 });
  const d = diffRuns(a, b);
  expect(d.added).toEqual([]);
  expect(d.removed).toEqual([]);
  expect(d.countMismatches).toEqual([]);
  expect(d.changed).toEqual([]);
});

test('a changed hit keeps the step of each side', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { stepId: addStep(a, 'start').id });
  addHit(b, { stepId: addStep(b, 'consent-1').id, consent: { ...consent, raw: { gcs: 'G111' } } });
  const d = diffRuns(a, b);
  expect(d.changed).toHaveLength(1);
  expect(d.changed[0]).toMatchObject({ a: { step: 'start' }, b: { step: 'consent-1' } });
  expect(d.changed[0]!.key).not.toHaveProperty('step');
});

test('pairs hits of a group by order, whatever their steps', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { t: 10 });
  addHit(a, { t: 20 });
  const sb = addStep(b, 'late');
  addHit(b, { t: 30, stepId: sb.id });
  addHit(b, { t: 40, stepId: sb.id });
  addHit(b, { t: 50, stepId: sb.id });
  const d = diffRuns(a, b);
  expect(d.added).toHaveLength(1);
  expect(d.added[0]!.t).toBe(50);
  expect(d.removed).toEqual([]);
});

test('a withdrawn epoch does not pair with a first reject', () => {
  const a = makeRun();
  a.consentEpochs.push(epoch(a.run.id, 'denied', 100));
  addHit(a, { t: 150 });
  const b = makeRun();
  b.consentEpochs.push(epoch(b.run.id, 'granted', 100), epoch(b.run.id, 'withdrawn', 200));
  addHit(b, { t: 250 });
  const d = diffRuns(a, b);
  expect(d.removed.map((h) => h.key.epoch)).toEqual(['denied']);
  expect(d.added.map((h) => h.key.epoch)).toEqual(['withdrawn']);
  expect(d.changed).toEqual([]);
});

test('byPage adds the page path to the key', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { page: 'http://localhost:3000/cart' });
  addHit(b, { page: 'http://localhost:3000/checkout' });
  expect(diffRuns(a, b).added).toEqual([]);
  const d = diffRuns(a, b, { byPage: true });
  expect(d.removed[0]!.key.page).toBe('/cart');
  expect(d.added[0]!.key.page).toBe('/checkout');
});

test('byPage strips the sandbox prefix from the key and keeps the raw page in the record', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { page: 'https://shop.example.com/web-pixels@aaa/custom/web-pixel-1@1/sandbox/modern/collections/yarn' });
  addHit(b, { page: 'https://shop.example.com/web-pixels@bbb/custom/web-pixel-1@2/sandbox/modern/collections/yarn' });
  addHit(b, { page: 'https://shop.example.com/collections/yarn' });
  const d = diffRuns(a, b, { byPage: true });
  expect(d.removed).toEqual([]);
  expect(d.added).toHaveLength(1);
  expect(d.countMismatches).toEqual([{ key: expect.objectContaining({ page: '/collections/yarn' }), a: 1, b: 2 }]);
  expect(a.hits[0]!.page).toContain('web-pixels@aaa');
});

test('byPage masks value-like path segments and keeps plain paths', () => {
  const a = makeRun();
  const pages = [
    'https://shop.example.com/checkouts/cn/Z2NwLXVzLWVhc3QxOjAxSFBXVEVTVDAwMDAwMDAx',
    'https://shop.example.com/100000000001/orders/0123456789abcdef0123456789abcdef',
    'https://shop.example.com/checkouts/123e4567-e89b-12d3-a456-426614174000',
    'https://shop.example.com/products/fake-tee',
    'https://shop.example.com/pages/about.html',
    'https://shop.example.com/web-pixels@aaa/custom/web-pixel-1@1/sandbox/modern/cart',
  ];
  for (const page of pages) addHit(a, { page });
  const keys = diffRuns(a, makeRun(), { byPage: true }).removed.map((h) => h.key.page).sort();
  expect(keys).toEqual([
    '/checkouts/cn/*', '/*/orders/*', '/checkouts/*', '/products/fake-tee', '/pages/about.html', '/cart',
  ].sort());
  expect(a.hits[0]!.page).toContain('Z2NwLXVz');
});

test('byPage masks email, percent-encoded and phone segments', () => {
  const a = makeRun();
  const pages = [
    'https://shop.example.com/account/pw-fixture%40example.com',
    'https://shop.example.com/account/pw-fixture@example.com',
    'https://shop.example.com/account/a%20b',
    'https://shop.example.com/account/+15555550123',
    'https://shop.example.com/account/cHdAZXhhbXBsZS5jb20',
    'https://shop.example.com/account/@pw-fixture',
    'https://shop.example.com/account/fake-tee',
  ];
  for (const page of pages) addHit(a, { page });
  const keys = diffRuns(a, makeRun(), { byPage: true }).removed.map((h) => h.key.page);
  expect(keys.sort()).toEqual(['/account/*', '/account/*', '/account/*', '/account/*', '/account/*', '/account/*', '/account/fake-tee']);
});

test('byPage masks a phone segment that only the value-shape check catches', () => {
  const a = makeRun();
  addHit(a, { page: 'https://shop.example.com/account/tel.555.555.0123.home' });
  addHit(a, { page: 'https://shop.example.com/account/fake-tee' });
  const keys = diffRuns(a, makeRun(), { byPage: true }).removed.map((h) => h.key.page).sort();
  expect(keys).toEqual(['/account/*', '/account/fake-tee']);
});

test('byPage groups a hit without a page by its frame URL, else under an empty page', () => {
  const a = makeRun();
  const b = makeRun();
  addHit(a, { page: null });
  addHit(b, { page: null });
  const framed = addHit(b, { page: null });
  b.requests.find((r) => r.id === framed.requestId)!.frameUrl = 'http://localhost:3000/web-pixels@x/sandbox/modern/cart';
  const d = diffRuns(a, b, { byPage: true });
  expect(d.added.map((h) => h.key.page)).toEqual(['/cart']);
  expect(d.countMismatches.map((m) => m.key.page)).toEqual(['/cart']);
  expect(d.changed).toEqual([]);
});

test('reports flag changes per host and kind', () => {
  const a = makeRun();
  const b = makeRun();
  const ha = addHit(a, {}, 'tracker.example.com');
  addFlag(a, ha, 'unknownDestination');
  const hb = addHit(b, {}, 'tracker.example.com');
  addFlag(b, hb, 'unknownDestination');
  addFlag(b, hb, 'unknownDestination');
  addFlag(b, addHit(b, {}, 'other.example.com'), 'stubBypass');
  expect(diffRuns(a, b).flags).toEqual([
    { host: 'other.example.com', kind: 'stubBypass', a: 0, b: 1, allowed: false },
    { host: 'tracker.example.com', kind: 'unknownDestination', a: 1, b: 2, allowed: false },
  ]);
});

test('marks unknownDestination changes allowed when the built-in check did not block them', () => {
  const a = makeRun();
  const b = makeRun();
  addFlag(a, addHit(a, {}, 'ok.example.com'), 'unknownDestination');
  addFlag(b, addHit(b, {}, 'ok.example.com'), 'unknownDestination');
  addFlag(b, addHit(b, {}, 'ok.example.com'), 'unknownDestination');
  const blocked = b.flags[0]!;
  const result = (pass: boolean, evidence: string[]) =>
    ({ type: 'result', id: newId('result'), runId: b.run.id, expectation: 'builtin: unknownDestination', pass, evidence }) as RunRecords['results'][number];
  a.results.push({ ...result(true, [a.flags[0]!.id]), runId: a.run.id });
  b.results.push(result(true, b.flags.map((f) => f.id)));
  expect(diffRuns(a, b).flags).toEqual([{ host: 'ok.example.com', kind: 'unknownDestination', a: 1, b: 2, allowed: true }]);
  b.results[0] = result(false, [blocked.id]);
  expect(diffRuns(a, b).flags[0]?.allowed).toBe(false);
});

test('marks platformHost changes allowed, with or without a built-in check result', () => {
  const a = makeRun();
  const b = makeRun();
  addFlag(a, addHit(a, {}, 'cdn.shopify.com'), 'platformHost');
  addFlag(b, addHit(b, {}, 'cdn.shopify.com'), 'platformHost');
  addFlag(b, addHit(b, {}, 'cdn.shopify.com'), 'platformHost');
  expect(diffRuns(a, b).flags).toEqual([{ host: 'cdn.shopify.com', kind: 'platformHost', a: 1, b: 2, allowed: true }]);
  b.results.push({ type: 'result', id: newId('result'), runId: b.run.id, expectation: 'builtin: unknownDestination', pass: false, evidence: [] } as RunRecords['results'][number]);
  expect(diffRuns(a, b).flags[0]?.allowed).toBe(true);
});

test('does not report a flag change when only the host port differs', () => {
  const a = makeRun();
  const b = makeRun();
  addFlag(a, addHit(a, {}, '127.0.0.1:41001'), 'unknownDestination');
  addFlag(b, addHit(b, {}, '127.0.0.1:41002'), 'unknownDestination');
  expect(diffRuns(a, b).flags).toEqual([]);
});

test('warns when record schema versions differ,treating a missing version as 0', () => {
  const d = diffRuns(makeRun(null), makeRun(1));
  expect(d.warnings).toHaveLength(1);
  expect(d.warnings[0]).toContain('0 and 1');
  expect(diffRuns(makeRun(1), makeRun(1)).warnings).toEqual([]);
});

const granted = { ...consent, analytics: 'granted' as const };
const shapeOf = (r: RunRecords, byPage = false) => hitShape(r, { byPage });

function pair(hitsA: Partial<Hit>[], hitsB: Partial<Hit>[]): [RunRecords, RunRecords] {
  const a = makeRun();
  const b = makeRun();
  for (const h of hitsA) addHit(a, h);
  for (const h of hitsB) addHit(b, h);
  return [a, b];
}

test('hitShape groups hits by key and tuple with a count, and holds no ID, time or URL', () => {
  const run = makeRun();
  addHit(run, { t: 5, ids: { client_id: true, user_id: false } });
  addHit(run, { t: 6, ids: { client_id: true } });
  addHit(run, { t: 7, consent: granted });
  const [shape] = shapeOf(run);
  expect(shape!.key).toEqual({ epoch: 'undecided', vendor: 'ga4', event: 'page_view' });
  expect(shape!.tuples).toHaveLength(2);
  expect(shape!.tuples.map((t) => t.count).sort()).toEqual([1, 2]);
  expect(shape!.tuples.find((t) => t.count === 2)).toMatchObject({ ids: ['client_id'], consent: { analytics: 'denied', gcs: 'G100', gcd: '' } });
  const text = JSON.stringify(shape);
  for (const leak of ['hit_', 'req_', 'localhost']) expect(text).not.toContain(leak);
});

test('diffShapes finds no drift in the same run', () => {
  const [a, b] = pair([{}, { vendor: 'meta', event: 'PageView' }], [{}, { vendor: 'meta', event: 'PageView' }]);
  expect(diffShapes(shapeOf(a), shapeOf(b))).toEqual({ added: [], removed: [], countChanges: [], gcdLetters: [], moved: [], drift: false });
});

test('a key on one side only is drift, and is also added or removed in diffRuns', () => {
  const [a, b] = pair([{}], [{}, { event: 'add_to_cart' }]);
  const d = diffShapes(shapeOf(a), shapeOf(b));
  expect(d.drift).toBe(true);
  expect(d.added).toMatchObject([{ key: { event: 'add_to_cart' }, wholeKey: true }]);
  expect(diffRuns(a, b).added.map((h) => h.key.event)).toEqual(['add_to_cart']);
  expect(diffShapes(shapeOf(b), shapeOf(a)).removed).toMatchObject([{ key: { event: 'add_to_cart' }, wholeKey: true }]);
});

test('a consent change is one tuple removed and one added', () => {
  const [a, b] = pair([{}], [{ consent: granted }]);
  const d = diffShapes(shapeOf(a), shapeOf(b));
  expect(d.drift).toBe(true);
  expect(d.removed).toHaveLength(1);
  expect(d.added).toHaveLength(1);
  expect(d.added[0]!.wholeKey).toBe(false);
});

test('a change in raw gcs, or in ID presence, is drift', () => {
  const [a, b] = pair([{}], [{ consent: { ...consent, raw: { gcs: 'G111' } } }]);
  expect(diffShapes(shapeOf(a), shapeOf(b)).drift).toBe(true);
  const [c, d] = pair([{ ids: { client_id: true } }], [{ ids: {} }]);
  expect(diffShapes(shapeOf(c), shapeOf(d)).drift).toBe(true);
});

test('a count-only change is listed and is not drift', () => {
  const [a, b] = pair([{}], [{}, {}, {}]);
  const d = diffShapes(shapeOf(a), shapeOf(b));
  expect(d.drift).toBe(false);
  expect(d.countChanges).toMatchObject([{ a: 1, b: 3 }]);
  expect(diffRuns(a, b).countMismatches).toHaveLength(1);
});

test('a new tuple inside a key on both sides is drift, although diffRuns shows a count mismatch and one added hit', () => {
  const [a, b] = pair([{ t: 1 }], [{ t: 1 }, { t: 2, consent: granted }]);
  const shape = diffShapes(shapeOf(a), shapeOf(b));
  expect(shape.drift).toBe(true);
  expect(shape.added).toMatchObject([{ wholeKey: false }]);
  const runs = diffRuns(a, b);
  expect(runs.countMismatches).toHaveLength(1);
  expect(runs.added).toHaveLength(1);
  expect(runs.changed).toEqual([]);
});

test('reordered tuples in a key are changed in diffRuns and are not drift', () => {
  const [a, b] = pair([{ t: 1 }, { t: 2, consent: granted }], [{ t: 1, consent: granted }, { t: 2 }]);
  expect(diffRuns(a, b).changed).toHaveLength(2);
  expect(diffShapes(shapeOf(a), shapeOf(b)).drift).toBe(false);
});

test('byPage adds the page path to the shape key', () => {
  const [a, b] = pair([{ page: 'http://localhost/a' }], [{ page: 'http://localhost/b' }]);
  expect(shapeOf(a, true)[0]!.key.page).toBe('/a');
  expect(diffShapes(shapeOf(a, true), shapeOf(b, true)).drift).toBe(true);
  expect(diffShapes(shapeOf(a), shapeOf(b)).drift).toBe(false);
});

const tuple = (count: number, over: Partial<ShapeTuple> = {}): ShapeTuple => ({ consent: { analytics: 'denied', gcs: 'G100' }, ids: [], count, ...over });
const shapeKey = (epoch: string, tuples: ShapeTuple[], vendor = 'meta'): ShapeKey => ({ key: { epoch, vendor, event: 'PageView' }, tuples });
const order = { epochOrder: ['undecided', 'granted', 'denied'] };

test('a sorted copy of the keys and consent fields gives no drift', () => {
  const a = [shapeKey('undecided', [tuple(1)])];
  const sorted: ShapeKey[] = [{ key: { vendor: 'meta', event: 'PageView', epoch: 'undecided' } as ShapeKey['key'], tuples: [{ ids: [], count: 1, consent: { gcs: 'G100', analytics: 'denied' } }] }];
  expect(diffShapes(a, sorted)).toMatchObject({ drift: false, added: [], removed: [], countChanges: [] });
});

test('a whole key that moves across one consent answer is a move, in both directions', () => {
  const early = [shapeKey('undecided', [tuple(1)])];
  const late = [shapeKey('granted', [tuple(1, { consent: { analytics: 'granted', gcs: 'G111' } })])];
  expect(diffShapes(early, late, order)).toMatchObject({ drift: false, added: [], removed: [], moved: [{ vendor: 'meta', event: 'PageView', from: 'undecided', to: 'granted', count: 1 }] });
  expect(diffShapes(late, early, order)).toMatchObject({ drift: false, moved: [{ from: 'granted', to: 'undecided' }] });
  expect(diffShapes(early, late).drift).toBe(true);
});

test('a partial move is a move', () => {
  const granted = tuple(1, { consent: { analytics: 'granted', gcs: 'G111' } });
  const a = [shapeKey('undecided', [tuple(1)]), shapeKey('granted', [granted])];
  const b = [shapeKey('granted', [{ ...granted, count: 2 }])];
  expect(diffShapes(a, b, order)).toMatchObject({ drift: false, moved: [{ from: 'undecided', to: 'granted', count: 1 }] });
});

test('a move across two answers, a changed total, or a hit that did not stay is drift', () => {
  const t = tuple(1);
  expect(diffShapes([shapeKey('undecided', [t])], [shapeKey('denied', [t])], order).drift).toBe(true);
  expect(diffShapes([shapeKey('undecided', [t]), shapeKey('granted', [t])], [shapeKey('granted', [t])], order).drift).toBe(true);
  const other = tuple(1, { ids: ['client_id'] });
  expect(diffShapes([shapeKey('undecided', [t, t])], [shapeKey('undecided', [other]), shapeKey('granted', [t])], order).drift).toBe(true);
  expect(diffShapes([shapeKey('undecided', [t])], [shapeKey('granted', [t])], { epochOrder: ['undecided', 'granted', 'undecided'] }).drift).toBe(true);
});

test('a hit that stayed and changed consent is drift, not a move', () => {
  const denied = tuple(1, { consent: { analytics: 'denied', gcs: 'G100' } });
  const granted = tuple(1, { consent: { analytics: 'granted', gcs: 'G111' } });
  const mixed = tuple(1, { consent: { analytics: 'mixed', gcs: 'G101' } });
  const a = [shapeKey('undecided', [{ ...denied, count: 2 }]), shapeKey('granted', [granted])];
  const b = [shapeKey('undecided', [mixed]), shapeKey('granted', [{ ...mixed, count: 2 }])];
  expect(mixed.ids).toEqual(denied.ids);
  expect(mixed.consent).not.toEqual(denied.consent);
  expect(diffShapes(a, b, order)).toMatchObject({ drift: true, moved: [] });
});

test('a moved hit that gains or loses an ID name is drift', () => {
  const plain = tuple(1);
  const granted = tuple(1, { consent: { analytics: 'granted', gcs: 'G111' } });
  const withId = { ...granted, ids: ['client_id'] };
  expect(withId.ids).not.toEqual(plain.ids);
  expect(diffShapes([shapeKey('undecided', [plain])], [shapeKey('granted', [withId])], order)).toMatchObject({ drift: true, moved: [] });
  const idPlain = tuple(1, { ids: ['client_id'] });
  expect(diffShapes([shapeKey('undecided', [idPlain])], [shapeKey('granted', [granted])], order)).toMatchObject({ drift: true, moved: [] });
  const a = [shapeKey('undecided', [plain]), shapeKey('granted', [granted])];
  const b = [shapeKey('granted', [granted, withId])];
  expect(diffShapes(a, b, order)).toMatchObject({ drift: true, moved: [] });
});

test('another vendor in the same epochs is compared as before', () => {
  const a = [shapeKey('undecided', [tuple(1)]), shapeKey('undecided', [tuple(1)], 'ga4')];
  const b = [shapeKey('granted', [tuple(1)]), shapeKey('undecided', [tuple(1)], 'ga4')];
  expect(diffShapes(a, b, order)).toMatchObject({ drift: false, moved: [{ vendor: 'meta' }] });
});

function addServerHit(run: RunRecords, over: Partial<Hit>): Hit {
  const hit = addHit(run, { vendor: 'meta-capi', event: 'Purchase', ...over }, 'graph.facebook.com');
  run.requests.find((r) => r.id === hit.requestId)!.captured = 'serverContainer';
  return hit;
}

function serverRun(serverT: number, linked: boolean): RunRecords {
  const run = makeRun();
  run.consentEpochs = [epoch(run.run.id, 'undecided', 0), epoch(run.run.id, 'granted', 100), epoch(run.run.id, 'denied', 200)];
  const pixel = addHit(run, { vendor: 'meta', event: 'Purchase', t: 120 });
  addServerHit(run, { t: serverT, ...(linked && { via: { hitId: pixel.id, by: 'eventId', confidence: 'exact' } }) });
  return run;
}

test('hitShape puts a linked server hit in the epoch of its via hit and an unlinked one under server', () => {
  const linked = serverRun(250, true);
  expect(linked.consentEpochs.find((e) => e.startT === 200)!.label).toBe('denied');
  expect(hitShape(linked).map((k) => `${k.key.epoch}/${k.key.vendor}`)).toEqual(['granted/meta', 'granted/meta-capi']);
  expect(hitShape(serverRun(250, false)).map((k) => `${k.key.epoch}/${k.key.vendor}`)).toEqual(['granted/meta', 'server/meta-capi']);
});

test('the time of a linked server hit within its via epoch does not change the shape', () => {
  expect(hitShape(serverRun(140, true))).toEqual(hitShape(serverRun(250, true)));
  expect(diffRuns(serverRun(140, true), serverRun(250, true))).toEqual({ warnings: [], added: [], removed: [], changed: [], countMismatches: [], flags: [] });
});

let pushN = 0;
function addPush(run: RunRecords, item: Record<string, unknown>, over: Partial<DataLayerEvent> = {}): void {
  pushN += 1;
  run.dataLayerEvents.push({
    type: 'dataLayerEvent', id: `dle_${pushN}`, runId: run.run.id, stepId: null, t: pushN, event: String(item.event ?? ''),
    gtmUniqueEventId: null, args: [item], isConsentCommand: false, frame: { main: true, n: 0 }, ...over,
  } as unknown as DataLayerEvent);
}

const embedded = { frame: { main: false, n: 1 } };

describe('push shapes in diffRuns', () => {
  test('runs without pushes have no dataLayer section', () => {
    expect(diffRuns(makeRun(), makeRun()).dataLayer).toBeUndefined();
  });

  test('names a missing path, a new path and a type change, and ignores values and counts', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'purchase', ecommerce: { value: 25.5, currency: 'USD' }, value: 10 });
    addPush(a, { event: 'purchase', ecommerce: { value: 1, currency: 'EUR' }, value: 3 });
    addPush(b, { event: 'purchase', value: '10', ecommerce: { currency: 'USD' }, extra: true });
    const d = diffRuns(a, b).dataLayer!;
    expect(d.pathsRemoved).toEqual([{ epoch: 'undecided', event: 'purchase', kind: 'object', frame: 'main', path: 'ecommerce.value', types: ['number'] }]);
    expect(d.pathsAdded).toEqual([{ epoch: 'undecided', event: 'purchase', kind: 'object', frame: 'main', path: 'extra', types: ['boolean'] }]);
    expect(d.typeChanges).toEqual([{ epoch: 'undecided', event: 'purchase', kind: 'object', frame: 'main', path: 'value', a: ['number'], b: ['string'] }]);
    expect(d.changed).toBe(true);
    expect(JSON.stringify(d)).not.toContain('25.5');
  });

  test('the same shapes in another order and count are not a change', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'a_event', x: 1 });
    addPush(a, { event: 'b_event', y: 'v' });
    addPush(b, { event: 'b_event', y: 'w' });
    addPush(b, { event: 'a_event', x: 2 });
    addPush(b, { event: 'a_event', x: 3 });
    expect(diffRuns(a, b).dataLayer).toMatchObject({ changed: false, moved: [] });
  });

  test('an event that is gone or new', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'old_event' });
    addPush(b, { event: 'new_event' });
    const d = diffRuns(a, b).dataLayer!;
    expect(d.eventsRemoved).toEqual([{ epoch: 'undecided', event: 'old_event', kind: 'object', frame: 'main' }]);
    expect(d.eventsAdded).toEqual([{ epoch: 'undecided', event: 'new_event', kind: 'object', frame: 'main' }]);
  });

  test('an event in another frame is removed and new, and the same event with acrossFrames', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'add_to_cart', currency: 'USD' }, embedded);
    addPush(b, { event: 'add_to_cart', currency: 'USD' });
    const split = diffRuns(a, b).dataLayer!;
    expect(split.eventsRemoved).toEqual([{ epoch: 'undecided', event: 'add_to_cart', kind: 'object', frame: 'embedded' }]);
    expect(split.eventsAdded).toEqual([{ epoch: 'undecided', event: 'add_to_cart', kind: 'object', frame: 'main' }]);
    expect(split.moved).toEqual([]);
    const merged = diffRuns(a, b, { acrossFrames: true }).dataLayer!;
    expect(merged.eventsRemoved).toEqual([]);
    expect(merged.eventsAdded).toEqual([]);
    expect(merged.changed).toBe(false);
    expect(merged.moved).toEqual([{ event: 'add_to_cart', kind: 'frame', pushKind: 'object', epoch: 'undecided', from: 'embedded', to: 'main' }]);
  });

  test('acrossFrames still reports a path that differs', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'add_to_cart', currency: 'USD' }, embedded);
    addPush(b, { event: 'add_to_cart' });
    expect(diffRuns(a, b, { acrossFrames: true }).dataLayer!.pathsRemoved.map((p) => p.path)).toEqual(['currency']);
  });

  test('an event that moved to the next consent epoch is a move, not a change', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'view_item', id: 'x' });
    b.consentEpochs.push(epoch(b.run.id, 'granted', 100));
    addPush(b, { event: 'view_item', id: 'x' }, { t: 200 });
    const d = diffRuns(a, b).dataLayer!;
    expect(d.moved).toEqual([{ event: 'view_item', kind: 'epoch', pushKind: 'object', frame: 'main', from: 'undecided', to: 'granted' }]);
    expect(d.eventsAdded).toEqual([]);
    expect(d.eventsRemoved).toEqual([]);
    expect(d.changed).toBe(false);
  });

  test('push groups come back in the same order whatever the push order', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'b_event' }, embedded);
    addPush(a, { event: 'a_event' });
    addPush(b, { event: 'a_event' });
    addPush(b, { event: 'b_event' }, embedded);
    expect(pushGroups(a)).toEqual(pushGroups(b));
  });

  test('keys that look like values read (other)', () => {
    const run = makeRun();
    addPush(run, { event: 'purchase', extra: { 'fake.person@example.test': 'pw-secret-value' } });
    const text = JSON.stringify(pushGroups(run));
    expect(text).toContain('extra.(other)');
    expect(text).not.toContain('fake.person');
    expect(text).not.toContain('pw-secret-value');
  });
});

describe('diffPushes', () => {
  const group = (over: Partial<PushGroup> = {}): PushGroup => ({ epoch: 'undecided', event: 'e', kind: 'object', frame: 'main', paths: [], ...over });

  test('a move needs neighbouring epochs and equal paths', () => {
    const paths = [{ path: 'x', types: ['string'] }];
    const order = ['undecided', 'granted', 'rejected'];
    expect(diffPushes([group({ paths })], [group({ epoch: 'granted', paths })], { epochOrder: order }).moved).toHaveLength(1);
    expect(diffPushes([group({ paths })], [group({ epoch: 'rejected', paths })], { epochOrder: order }).moved).toHaveLength(0);
    expect(diffPushes([group({ paths })], [group({ epoch: 'granted', paths: [] })], { epochOrder: order }).changed).toBe(true);
  });

  test('a Shopify name is never merged into a purchase group recorded in its own epoch', () => {
    const x = [{ path: 'event', types: ['string'] }];
    const d = diffPushes(
      [group({ event: 'checkout_completed', paths: [...x, { path: 'only_cc', types: ['string'] }] }), group({ event: 'purchase', paths: x })],
      [group({ event: 'purchase', paths: x }), group({ epoch: 'granted', event: 'purchase', paths: x })],
    );
    expect(d.changed).toBe(true);
    expect(JSON.stringify(d)).not.toContain('renamed from');
    expect(d.eventsRemoved.map((r) => r.event)).toContain('checkout_completed');
  });

  test('a paths key named by the events target applies when the target is a Shopify name', () => {
    const eventMap = parseEventMap(JSON.stringify({ events: { order_done: 'checkout_completed' }, paths: { checkout_completed: { total: 'value' } } }), 'm.json');
    const d = diffPushes([group({ event: 'order_done', paths: [{ path: 'total', types: ['number'] }] })], [group({ event: 'checkout_completed', paths: [{ path: 'value', types: ['number'] }] })], { eventMap });
    expect(d.changed).toBe(false);
  });

  test('the built-in table makes a Shopify name and its GA4 name the same event', () => {
    const paths = [{ path: 'value', types: ['number'] }];
    const d = diffPushes([group({ event: 'checkout_completed', paths })], [group({ event: 'purchase', paths })]);
    expect(d.changed).toBe(false);
    expect(diffPushes([group({ event: 'custom_a', paths })], [group({ event: 'custom_b', paths })]).changed).toBe(true);
  });

  test('two runs that both push one recorded name report it as recorded', () => {
    const d = diffPushes([group({ event: 'checkout_completed', paths: [] })], [group({ event: 'checkout_completed', paths: [{ path: 'x', types: ['string'] }] })]);
    expect(d.pathsAdded).toEqual([{ epoch: 'undecided', event: 'checkout_completed', kind: 'object', frame: 'main', path: 'x', types: ['string'] }]);
  });

  test('a run with both names against a run with one reports one removed event', () => {
    const d = diffPushes([group({ event: 'checkout_completed' }), group({ event: 'purchase' })], [group({ event: 'purchase' })]);
    expect(d.eventsRemoved.map((e) => e.event)).toEqual(['checkout_completed']);
    expect(d.eventsAdded).toEqual([]);
    expect(d.changed).toBe(true);
  });

  test('a pair joined by the table is named as side b pushed it, with renamedFrom', () => {
    const d = diffPushes([group({ event: 'checkout_completed' })], [group({ event: 'purchase', paths: [{ path: 'coupon', types: ['string'] }] })]);
    expect(d.pathsAdded).toEqual([expect.objectContaining({ event: 'purchase', renamedFrom: 'checkout_completed', path: 'coupon' })]);
    expect(JSON.stringify(d)).not.toMatch(/"event":"checkout_completed"/);
    const same = diffPushes([group({ event: 'checkout_completed' })], [group({ event: 'purchase' })]);
    expect(same.changed).toBe(false);
  });

  test('a removed event keeps side a name and an added event side b name', () => {
    const d = diffPushes([group({ event: 'old_one' })], [group({ event: 'new_one' })]);
    expect(d.eventsRemoved[0]).not.toHaveProperty('renamedFrom');
    expect(d.eventsRemoved.map((e) => e.event)).toEqual(['old_one']);
    expect(d.eventsAdded.map((e) => e.event)).toEqual(['new_one']);
  });

  test('two events of one run that map to one name stay two nodes', () => {
    const eventMap = parseEventMap(JSON.stringify({ events: { custom_a: 'custom_c', custom_b: 'custom_c' } }), 'm.json');
    const d = diffPushes([group({ event: 'custom_a' }), group({ event: 'custom_b' })], [group({ event: 'custom_c' })], { eventMap });
    expect(d.eventsRemoved).toHaveLength(1);
    expect(d.eventsRemoved[0]!.event).toBe('custom_b');
    expect(d.eventsAdded).toEqual([]);
  });

  test('a kind change with equal paths is a change', () => {
    const d = diffPushes([group({ kind: 'gtag', paths: [{ path: 'x', types: ['string'] }] })], [group({ kind: 'object', paths: [{ path: 'x', types: ['string'] }] })]);
    expect(d.kindChanged).toHaveLength(1);
    expect(d.changed).toBe(true);
  });

  test('a move alone is not a change', () => {
    const paths = [{ path: 'x', types: ['string'] }];
    const d = diffPushes([group({ paths })], [group({ epoch: 'granted', paths })], { epochOrder: ['undecided', 'granted'] });
    expect(d.moved).toHaveLength(1);
    expect(d.changed).toBe(false);
  });

  test('a user map renames an event and a path of the first side', () => {
    const eventMap = parseEventMap(JSON.stringify({ events: { custom_a: 'custom_b' }, paths: { custom_b: { 'ecommerce.total': 'value' } } }), 'm.json');
    const a = [group({ event: 'custom_a', paths: [{ path: 'ecommerce.total', types: ['number'] }] })];
    const b = [group({ event: 'custom_b', paths: [{ path: 'value', types: ['number'] }] })];
    expect(diffPushes(a, b, { eventMap }).changed).toBe(false);
    expect(diffPushes(a, b).changed).toBe(true);
  });

  test('a pair matched by recorded name uses a paths entry keyed by its GA4 name', () => {
    const eventMap = parseEventMap(JSON.stringify({ paths: { purchase: { total: 'value' } } }), 'm.json');
    const a = [group({ event: 'checkout_completed', paths: [{ path: 'total', types: ['number'] }] })];
    const b = [group({ event: 'checkout_completed', paths: [{ path: 'value', types: ['number'] }] })];
    expect(diffPushes(a, b, { eventMap }).changed).toBe(false);
  });

  test('a pair matched by recorded name does not take the paths entry of an event renamed to its GA4 name', () => {
    const eventMap = parseEventMap(JSON.stringify({ events: { custom_a: 'purchase' }, paths: { purchase: { total: 'value' } } }), 'm.json');
    const a = [group({ event: 'checkout_completed', paths: [{ path: 'total', types: ['number'] }] })];
    const b = [group({ event: 'checkout_completed', paths: [{ path: 'total', types: ['number'] }] })];
    expect(diffPushes(a, b, { eventMap }).changed).toBe(false);
  });

  test('a removed event keeps its side a name when its pair joins in one epoch and cannot match', () => {
    const a = [group({ event: 'checkout_completed' })];
    const b = [group({ event: 'purchase', frame: 'embedded' })];
    const d = diffPushes(a, b);
    expect(d.eventsRemoved).toEqual([{ epoch: 'undecided', event: 'checkout_completed', kind: 'object', frame: 'main' }]);
    expect(d.eventsAdded).toEqual([{ epoch: 'undecided', event: 'purchase', kind: 'object', frame: 'embedded' }]);
  });
});

describe('pairNames', () => {
  const NAMES = ['checkout_completed', 'order_done', 'purchase'];
  const EPOCHS = ['undecided', 'granted', 'denied'];
  const eventMap = parseEventMap(JSON.stringify({ events: { checkout_completed: 'purchase', order_done: 'purchase' } }), 'm.json');
  const keyOf = (g: { epoch: string; event: string }): string => JSON.stringify([g.epoch, g.event]);
  const cells = EPOCHS.flatMap((epoch) => NAMES.map((event) => ({ epoch, event })));
  const sides: { epoch: string; event: string }[][] = [];
  for (let m = 0; m < 1 << cells.length; m++) {
    const picked = cells.filter((_, i) => m & (1 << i));
    if (picked.length <= 2) sides.push(picked);
  }
  const toGroups = (cs: { epoch: string; event: string }[], tag: string | null): PushGroup[] =>
    cs.map((c) => ({ ...c, kind: 'object', frame: 'main', paths: [{ path: tag === null ? 'x' : `${tag}.${c.epoch}.${c.event}`, types: ['string'] }] }));

  const assertInvariants = (a: PushGroup[], b: PushGroup[]): void => {
    const out = pairNames(a, b, eventMap, { epochOrder: EPOCHS });
    expect(out).toHaveLength(a.length);
    const outKeys = out.map(keyOf);
    expect(new Set(outKeys).size).toBe(new Set(a.map(keyOf)).size);
    out.forEach((o, i) => {
      expect(o.epoch).toBe(a[i]!.epoch);
      expect(o.paths.length).toBeGreaterThan(0);
    });
    const inA = new Set(a.map(keyOf));
    const inB = new Set(b.map(keyOf));
    const joinedByTarget = new Map<string, Set<string>>();
    out.forEach((o, i) => {
      const rec = a[i]!;
      if (inB.has(keyOf(rec))) {
        expect(o.event).toBe(rec.event);
        expect(o.renamedFrom).toBeUndefined();
      }
      if (o.renamedFrom === undefined) {
        expect(o.event).toBe(rec.event);
        return;
      }
      expect(o.renamedFrom).toBe(rec.event);
      expect(inB.has(keyOf(rec))).toBe(false);
      joinedByTarget.set(o.event, (joinedByTarget.get(o.event) ?? new Set()).add(keyOf(rec)));
    });
    for (const [name, froms] of joinedByTarget) {
      const free = new Set(b.filter((g) => g.event === name && !inA.has(keyOf(g))).map(keyOf));
      expect(froms.size).toBeLessThanOrEqual(free.size);
    }
    const renamed = out.filter((o) => o.renamedFrom !== undefined).map((o) => keyOf({ epoch: o.epoch, event: o.event }));
    for (const k of renamed) expect(outKeys.filter((x) => x === k)).toHaveLength(1);
  };

  test('every first-side group has one output, no two first-side names share a node, renamedFrom is the joined group, recorded names pair first', () => {
    let n = 0;
    for (const [ta, tb] of [['a', 'b'], [null, null]] as const) {
      for (const sa of sides) {
        for (const sb of sides) {
          assertInvariants(toGroups(sa, ta), toGroups(sb, tb));
          n++;
        }
      }
    }
    expect(n).toBe(2 * sides.length ** 2);
  });

  test('a join across epochs never gives two first-side events one name', () => {
    const order = ['undecided', 'granted', 'denied'];
    const a = toGroups([{ epoch: 'granted', event: 'checkout_completed' }, { epoch: 'granted', event: 'order_done' }], null);
    const b = toGroups([{ epoch: 'undecided', event: 'purchase' }, { epoch: 'denied', event: 'purchase' }], null);
    const out = pairNames(a, b, eventMap, { epochOrder: order });
    expect(out.map((o) => o.event)).toEqual(['purchase', 'order_done']);
    const d = diffPushes(a, b, { eventMap, epochOrder: order });
    expect(d.moved).toHaveLength(1);
    expect(d.eventsRemoved.map((e) => e.event)).toEqual(['order_done']);
  });
});

describe('push kind in diffRuns', () => {
  test('a gtag purchase and an object purchase in one run are two groups', () => {
    const run = makeRun();
    addPush(run, { event: 'purchase', ecommerce: { value: 1 } });
    addPush(run, { event: 'purchase' }, { args: ['event', 'purchase', { value: 1 }] });
    expect(pushGroups(run).map((g) => [g.event, g.kind])).toEqual([['purchase', 'gtag'], ['purchase', 'object']]);
  });

  test('one purchase on each side with different kinds pairs and adds one warning', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'checkout_completed', value: 1 });
    addPush(b, { event: 'purchase' }, { args: ['event', 'purchase', { value: 1 }] });
    const result = diffRuns(a, b);
    expect(result.warnings).toEqual(['push kind changed: purchase (renamed from checkout_completed)']);
    expect(result.dataLayer!.eventsRemoved).toEqual([]);
    expect(result.dataLayer!.eventsAdded).toEqual([]);
    expect(result.dataLayer!.pathsRemoved).toEqual([]);
  });

  describe('the event name path in a kind-changed pair', () => {
    const gtag = (body: Record<string, unknown>) => ['event', 'x', body];

    test('the object form and the gtag form of one event differ only in kind', () => {
      const a = makeRun();
      const b = makeRun();
      addPush(a, { event: 'x', a: 1 });
      addPush(b, { event: 'x' }, { args: gtag({ a: 1 }) });
      expect(pushGroups(a)[0]!.paths.map((p) => p.path)).toContain('event');
      expect(pushGroups(b)[0]!.paths.map((p) => p.path)).not.toContain('event');
      const d = diffRuns(a, b);
      expect(d.dataLayer!.kindChanged).toHaveLength(1);
      expect(d.warnings).toContain('push kind changed: x');
      expect(d.dataLayer!.pathsRemoved).toEqual([]);
      expect(d.dataLayer!.pathsAdded).toEqual([]);
      expect(d.dataLayer!.typeChanges).toEqual([]);
    });

    test('a key the gtag form drops is still removed', () => {
      const a = makeRun();
      const b = makeRun();
      addPush(a, { event: 'x', a: 1 });
      addPush(b, { event: 'x' }, { args: gtag({}) });
      expect(pushGroups(a)[0]!.paths.map((p) => p.path)).toContain('a');
      const d = diffRuns(a, b);
      expect(d.dataLayer!.kindChanged).toHaveLength(1);
      expect(d.dataLayer!.pathsRemoved.map((p) => p.path)).toEqual(['a']);
    });

    test.each([['object to gtag'], ['gtag to object']])('a gtag body with its own event key compares as before, %s', (dir) => {
      const a = makeRun();
      const b = makeRun();
      const [first, second] = dir === 'object to gtag' ? [a, b] : [b, a];
      addPush(first, { event: 'x', a: 1 });
      addPush(second, { event: 'x' }, { args: gtag({ event: 'x', a: 1 }) });
      expect(pushGroups(second)[0]!.paths.map((p) => p.path)).toContain('event');
      const d = diffRuns(a, b);
      expect(d.dataLayer!.kindChanged).toHaveLength(1);
      expect(d.dataLayer!.pathsAdded).toEqual([]);
      expect(d.dataLayer!.pathsRemoved).toEqual([]);
      expect(d.dataLayer!.typeChanges).toEqual([]);
    });

    test('the reverse direction adds no event path', () => {
      const a = makeRun();
      const b = makeRun();
      addPush(a, { event: 'x' }, { args: gtag({ a: 1 }) });
      addPush(b, { event: 'x', a: 1 });
      expect(pushGroups(b)[0]!.paths.map((p) => p.path)).toContain('event');
      expect(pushGroups(a)[0]!.paths.map((p) => p.path)).not.toContain('event');
      const d = diffRuns(a, b);
      expect(d.dataLayer!.kindChanged).toHaveLength(1);
      expect(d.dataLayer!.pathsAdded).toEqual([]);
      expect(d.dataLayer!.pathsRemoved).toEqual([]);
    });
  });
});

describe('renamed pairs in diffPushes', () => {
  const ORDER = ['undecided', 'granted', 'denied'];
  const g = (epoch: string, event: string, over: Partial<PushGroup> = {}): PushGroup => ({ epoch, event, kind: 'object', frame: 'main', paths: [{ path: 'x', types: ['string'] }], ...over });
  const other = [{ path: 'y', types: ['number'] }];
  const map = parseEventMap(JSON.stringify({ events: { checkout_completed: 'purchase', order_done: 'purchase' } }), 'm.json');

  test('a join across neighbour epochs is one move that names both recorded names', () => {
    const d = diffPushes([g('undecided', 'checkout_completed')], [g('granted', 'purchase')], { epochOrder: ORDER });
    expect(d.moved).toEqual([{ event: 'purchase', renamedFrom: 'checkout_completed', kind: 'epoch', pushKind: 'object', frame: 'main', from: 'undecided', to: 'granted' }]);
    expect(d.eventsAdded).toEqual([]);
    expect(d.eventsRemoved).toEqual([]);
  });

  test('a move of an event with the same recorded name has no renamedFrom', () => {
    const d = diffPushes([g('undecided', 'purchase')], [g('granted', 'purchase')], { epochOrder: ORDER });
    expect(d.moved).toEqual([{ event: 'purchase', kind: 'epoch', pushKind: 'object', frame: 'main', from: 'undecided', to: 'granted' }]);
  });

  test('a frame move of a joined pair names the recorded name, and a kind-merged move has no pushKind', () => {
    const d = diffPushes([g('undecided', 'checkout_completed', { frame: 'embedded' })], [g('undecided', 'purchase')], { acrossFrames: true });
    expect(d.moved).toEqual([{ event: 'purchase', renamedFrom: 'checkout_completed', kind: 'frame', pushKind: 'object', epoch: 'undecided', from: 'embedded', to: 'main' }]);
    const noKind: PushGroup = { ...g('undecided', 'checkout_completed'), kind: undefined };
    const merged = diffPushes([noKind], [g('granted', 'purchase')], { epochOrder: ORDER });
    expect(merged.moved).toEqual([{ event: 'purchase', renamedFrom: 'checkout_completed', kind: 'epoch', frame: 'main', from: 'undecided', to: 'granted' }]);
  });

  test('a kind change of a joined pair names the recorded name', () => {
    const d = diffPushes([g('undecided', 'checkout_completed')], [g('undecided', 'purchase', { kind: 'gtag' })]);
    expect(d.kindChanged).toEqual([{ epoch: 'undecided', event: 'purchase', frame: 'main', from: 'object', to: 'gtag', renamedFrom: 'checkout_completed' }]);
  });

  test.each([
    ['checkout_completed then order_done', ['checkout_completed', 'order_done']],
    ['order_done then checkout_completed', ['order_done', 'checkout_completed']],
  ])('a join that cannot become a move is not claimed (%s)', (_name, names) => {
    const [first, second] = names as [string, string];
    const aSide = [
      g('undecided', first, { paths: other }),
      g('denied', second),
    ];
    const d = diffPushes(aSide, [g('granted', 'purchase')], { epochOrder: ORDER, eventMap: map });
    expect(d.moved).toEqual([{ event: 'purchase', renamedFrom: second, kind: 'epoch', pushKind: 'object', frame: 'main', from: 'denied', to: 'granted' }]);
    expect(d.eventsRemoved).toEqual([{ epoch: 'undecided', event: first, kind: 'object', frame: 'main' }]);
    expect(d.eventsAdded).toEqual([]);
  });

  describe('four epoch labels', () => {
    const L = ['undecided', 'granted', 'denied', 'withdrawn'];
    const mv = (event: string, from: string, to: string, renamedFrom?: string) => ({ event, ...(renamedFrom === undefined ? {} : { renamedFrom }), kind: 'epoch', pushKind: 'object', frame: 'main', from, to });
    const ref = (epoch: string, event: string) => ({ epoch, event, kind: 'object', frame: 'main' });

    test('each renamed move goes to the epoch pairNames chose', () => {
      const a = [g('undecided', 'checkout_completed'), g('denied', 'order_done')];
      const b = [g('granted', 'purchase'), g('withdrawn', 'purchase')];
      const d = diffPushes(a, b, { epochOrder: L, eventMap: map });
      expect(d.moved).toHaveLength(2);
      expect(d.moved).toContainEqual(mv('purchase', 'undecided', 'granted', 'checkout_completed'));
      expect(d.moved).toContainEqual(mv('purchase', 'denied', 'withdrawn', 'order_done'));
      expect(d.eventsRemoved).toEqual([]);
      expect(d.eventsAdded).toEqual([]);
      expect(d.changed).toBe(false);
    });

    test('a joinedTo key on an input is ignored', () => {
      const s1 = { ...g('undecided', 'purchase'), joinedTo: 'withdrawn' };
      expect(s1.joinedTo).toBe('withdrawn');
      const d1 = diffPushes([s1], [g('granted', 'purchase')], { epochOrder: L });
      expect(d1).toEqual(diffPushes([g('undecided', 'purchase')], [g('granted', 'purchase')], { epochOrder: L }));
      expect(d1.moved).toEqual([mv('purchase', 'undecided', 'granted')]);
      expect(d1.eventsRemoved).toEqual([]);
      expect(d1.eventsAdded).toEqual([]);
      const s2 = { ...g('undecided', 'purchase'), joinedTo: 'denied' };
      expect(s2.joinedTo).toBe('denied');
      const o3 = ['undecided', 'granted', 'denied'];
      const d2 = diffPushes([s2], [g('denied', 'purchase')], { epochOrder: o3 });
      expect(d2).toEqual(diffPushes([g('undecided', 'purchase')], [g('denied', 'purchase')], { epochOrder: o3 }));
      expect(d2.moved).toEqual([]);
      expect(d2.eventsRemoved).toEqual([ref('undecided', 'purchase')]);
      expect(d2.eventsAdded).toEqual([ref('denied', 'purchase')]);
    });

    test('pairNames records the target epoch of a cross-epoch join', () => {
      const a = [g('undecided', 'checkout_completed'), g('denied', 'order_done')];
      const b = [g('granted', 'purchase'), g('withdrawn', 'purchase')];
      const named = pairNames(a, b, map, { epochOrder: L });
      expect(named.find((n) => n.renamedFrom === 'checkout_completed')).toMatchObject({ epoch: 'undecided', joinedTo: 'granted' });
      expect(named.find((n) => n.renamedFrom === 'order_done')).toMatchObject({ epoch: 'denied', joinedTo: 'withdrawn' });
      for (const n of pairNames(a, b, map, {})) {
        expect(n.renamedFrom).toBeUndefined();
        expect(n.joinedTo).toBeUndefined();
      }
      const s = { ...g('undecided', 'purchase'), joinedTo: 'denied' };
      expect(s.joinedTo).toBe('denied');
      const out = pairNames([s], [g('denied', 'purchase')], map, { epochOrder: ['undecided', 'granted', 'denied'] });
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ epoch: 'undecided', event: 'purchase' });
      expect(out[0]!.renamedFrom).toBeUndefined();
      expect(out[0]!.joinedTo).toBeUndefined();
    });

    test('a same-name move with no join keeps the greedy order', () => {
      const d = diffPushes([g('undecided', 'purchase'), g('denied', 'purchase')], [g('granted', 'purchase'), g('withdrawn', 'purchase')], { epochOrder: L });
      expect(d.moved).toEqual([mv('purchase', 'denied', 'granted')]);
      expect(d.eventsRemoved).toEqual([ref('undecided', 'purchase')]);
      expect(d.eventsAdded).toEqual([ref('withdrawn', 'purchase')]);
    });

    test('epoch moves are the joins pairNames made, on every small input', () => {
      const labels = L;
      const events = ['checkout_completed', 'order_done', 'purchase'];
      const singles = labels.flatMap((l) => events.map((e) => g(l, e)));
      const sides: PushGroup[][] = [[], ...singles.map((x) => [x])];
      for (let i = 0; i < singles.length; i++) for (let j = i + 1; j < singles.length; j++) sides.push([singles[i]!, singles[j]!]);
      expect(sides).toHaveLength(79);
      let withJoin = 0;
      let withTwo = 0;
      for (const a of sides) {
        for (const b of sides) {
          const named = pairNames(a, b, map, { epochOrder: L });
          const expected = named.filter((n) => n.joinedTo !== undefined && n.joinedTo !== n.epoch).map((n) => ({ event: n.event, renamedFrom: n.renamedFrom, from: n.epoch, to: n.joinedTo! }));
          if (expected.length > 0) withJoin++;
          if (expected.length === 2 && expected[0]!.to !== expected[1]!.to) withTwo++;
          const d = diffPushes(a, b, { epochOrder: L, eventMap: map });
          const epochMoves = d.moved.filter((m) => m.kind === 'epoch');
          const key = (m: { event: string; renamedFrom?: string; from: string; to: string }) => JSON.stringify([m.event, m.renamedFrom ?? null, m.from, m.to]);
          expect(new Set(epochMoves.filter((m) => m.renamedFrom !== undefined).map(key))).toEqual(new Set(expected.map(key)));
          for (const m of expected) expect(d.eventsRemoved.some((r) => r.epoch === m.from && r.event === m.renamedFrom)).toBe(false);
          const targets = epochMoves.map((m) => JSON.stringify([m.to, m.event, m.pushKind, m.frame]));
          expect(new Set(targets).size).toBe(targets.length);
          for (const t of epochMoves) expect(d.eventsAdded.some((x) => x.epoch === t.to && x.event === t.event && x.kind === t.pushKind && x.frame === t.frame)).toBe(false);
          expect(epochMoves.length + d.eventsRemoved.length).toBeLessThanOrEqual(a.length);
        }
      }
      expect(withJoin).toBeGreaterThan(0);
      expect(withTwo).toBeGreaterThan(0);
    });

    test('a large input with many joins grows no faster than quadratic in reads', () => {
      const run = (size: number) => {
        let reads = 0;
        const counted = (x: PushGroup): PushGroup => new Proxy(x, { get: (t, k, r) => (reads++, Reflect.get(t, k, r)) });
        const a: PushGroup[] = [];
        const b: PushGroup[] = [];
        const events: Record<string, string> = {};
        for (let i = 0; i < size; i++) {
          const k = i % 4;
          const t = k === 3 ? 2 : k + 1;
          a.push(counted(g(L[k]!, `r${i}`)), counted(g(L[k]!, `s${i}`)));
          b.push(counted(g(L[t]!, `p${i}`)), counted(g(L[t]!, `s${i}`)));
          events[`r${i}`] = `p${i}`;
        }
        const big = parseEventMap(JSON.stringify({ events }), 'big.json');
        reads = 0;
        const d = diffPushes(a, b, { epochOrder: L, eventMap: big });
        expect(d.moved.filter((m) => m.kind === 'epoch')).toHaveLength(2 * size);
        expect(d.eventsRemoved).toEqual([]);
        expect(d.eventsAdded).toEqual([]);
        return reads;
      };
      const small = run(250);
      expect(small).toBeGreaterThan(0);
      expect(run(500)).toBeLessThanOrEqual(6 * small);
    });
  });

  const pathMap = parseEventMap(JSON.stringify({ events: { checkout_completed: 'purchase', order_done: 'purchase' }, paths: { purchase: { y: 'x' } } }), 'm.json');
  const gates: [string, PushGroup[], PushGroup, string, string, EventMap | undefined][] = [
    ['not a neighbour', [g('undecided', 'FIRST'), g('granted', 'SECOND')], g('denied', 'purchase'), 'granted', 'denied', map],
    ['another push kind', [g('undecided', 'FIRST', { kind: 'gtag' }), g('denied', 'SECOND')], g('granted', 'purchase'), 'denied', 'granted', map],
    ['another frame', [g('undecided', 'FIRST', { frame: 'embedded' }), g('denied', 'SECOND')], g('granted', 'purchase'), 'denied', 'granted', map],
    ['other types', [g('undecided', 'FIRST', { paths: [{ path: 'x', types: ['number'] }] }), g('denied', 'SECOND')], g('granted', 'purchase'), 'denied', 'granted', map],
    ['paths that differ raw and match mapped', [g('undecided', 'FIRST', { paths: [{ path: 'z', types: ['string'] }] }), g('denied', 'SECOND', { paths: other.map((p) => ({ ...p, types: ['string'] })) })], g('granted', 'purchase'), 'denied', 'granted', pathMap],
  ];
  test.each(gates.flatMap((c) => [[c[0], 0, ...c.slice(1)], [c[0], 1, ...c.slice(1)]]))('a join that fails a gate does not steal the target (%s, order %i)', (_name, flip, ...rest) => {
    const [aSide, target, from, to, userMap] = rest as [PushGroup[], PushGroup, string, string, EventMap | undefined];
    const names = flip === 0 ? ['checkout_completed', 'order_done'] : ['order_done', 'checkout_completed'];
    const named = aSide.map((x) => ({ ...x, event: x.event === 'FIRST' ? names[0]! : names[1]! }));
    const d = diffPushes(named, [target], { epochOrder: ORDER, eventMap: userMap });
    expect(d.moved).toEqual([expect.objectContaining({ event: 'purchase', renamedFrom: names[1], kind: 'epoch', from, to })]);
    expect(d.eventsRemoved.map((e) => e.event)).toEqual([names[0]]);
  });

  test('a first side that spans frames joins as one node when acrossFrames is set', () => {
    const xy = [{ path: 'x', types: ['string'] }, { path: 'y', types: ['number'] }];
    const aSide = [
      g('undecided', 'checkout_completed'),
      g('undecided', 'checkout_completed', { frame: 'embedded', paths: other }),
      g('denied', 'order_done', { paths: xy }),
    ];
    const target = [g('granted', 'purchase', { paths: xy })];
    const across = diffPushes(aSide, target, { epochOrder: ORDER, eventMap: map, acrossFrames: true });
    expect(across.moved).toEqual([expect.objectContaining({ renamedFrom: 'checkout_completed', kind: 'epoch', from: 'undecided', to: 'granted' })]);
    expect(across.eventsRemoved.map((e) => e.event)).toEqual(['order_done']);
    const apart = diffPushes(aSide, target, { epochOrder: ORDER, eventMap: map });
    expect(apart.moved).toEqual([expect.objectContaining({ renamedFrom: 'order_done', from: 'denied', to: 'granted' })]);
  });

  test('without an epoch order no join crosses epochs', () => {
    const a = [g('undecided', 'checkout_completed')];
    const b = [g('granted', 'purchase')];
    expect(pairNames(a, b, map, {}).map((x) => x.renamedFrom)).toEqual([undefined]);
    const d = diffPushes(a, b, { eventMap: map });
    expect(d.moved).toEqual([]);
    expect(d.eventsRemoved.map((e) => e.event)).toEqual(['checkout_completed']);
    expect(d.eventsAdded.map((e) => e.event)).toEqual(['purchase']);
  });

  test('a cross-epoch join needs the same kind, frame and types', () => {
    const run = (to: PushGroup) => diffPushes([g('undecided', 'checkout_completed')], [to], { epochOrder: ORDER });
    expect(run(g('granted', 'purchase')).moved).toHaveLength(1);
    expect(run(g('granted', 'purchase', { kind: 'gtag' })).moved).toEqual([]);
    expect(run(g('granted', 'purchase', { frame: 'embedded' })).moved).toEqual([]);
    expect(run(g('granted', 'purchase', { paths: other })).moved).toEqual([]);
  });

  const names = ['checkout_completed', 'order_done', 'purchase'];
  const cells = ORDER.flatMap((epoch) => names.map((event) => ({ epoch, event })));
  const sides: { epoch: string; event: string }[][] = [];
  for (let m = 0; m < 1 << cells.length; m++) {
    const picked = cells.filter((_, i) => m & (1 << i));
    if (picked.length <= 2) sides.push(picked);
  }
  const variant = (c: { epoch: string; event: string }, v: number): PushGroup => {
    const joinable = c.event !== 'purchase';
    if (v === 1) return g(c.epoch, c.event, c.event === 'purchase' ? { kind: 'gtag' } : c.event === 'order_done' ? { paths: other } : {});
    if (v === 2) return g(c.epoch, c.event, joinable ? { paths: [{ path: 'x', types: ['number'] }] } : {});
    if (v === 3) return g(c.epoch, c.event, { frame: 'embedded' });
    return g(c.epoch, c.event);
  };

  test('every dataLayer entry names the event as one run pushed it, and renamedFrom is there exactly when a pair joined', () => {
    let checked = 0;
    const seen = { pathsAdded: 0, pathsRemoved: 0, typeChanges: 0, kindChanged: 0, epochMoved: 0, frameMoved: 0, eventsAdded: 0, eventsRemoved: 0, renamedRemoved: 0 };
    const variantPairs: [number, number][] = [[0, 0], [0, 1], [1, 0], [0, 2], [0, 3], [3, 0]];
    for (const acrossFrames of [false, true]) {
      for (const [va, vb] of variantPairs) {
        for (const sa of sides) {
          for (const sb of sides) {
            const a = sa.map((c) => variant(c, va));
            const b = sb.map((c) => variant(c, vb));
            const d = diffPushes(a, b, { epochOrder: ORDER, eventMap: map, acrossFrames });
            const inA = (epoch: string, event: string): boolean => a.some((x) => x.epoch === epoch && x.event === event);
            const aNames = new Set(a.map((x) => x.event));
            const bNames = new Set(b.map((x) => x.event));
            const inNodeEpoch = (e: { epoch: string; event: string; renamedFrom?: string }): void => {
              expect(bNames.has(e.event) || aNames.has(e.event)).toBe(true);
              expect(e.renamedFrom !== undefined).toBe(!inA(e.epoch, e.event));
              if (e.renamedFrom !== undefined) {
                expect(inA(e.epoch, e.renamedFrom)).toBe(true);
                expect(bNames.has(e.event)).toBe(true);
              }
            };
            for (const list of [d.pathsAdded, d.pathsRemoved, d.typeChanges, d.kindChanged]) list.forEach(inNodeEpoch);
            for (const e of d.eventsRemoved) {
              expect(inA(e.epoch, e.event)).toBe(true);
              expect(e).not.toHaveProperty('renamedFrom');
              if (!bNames.has(e.event)) seen.renamedRemoved++;
            }
            expect(new Set(d.eventsRemoved.map((e) => JSON.stringify([e.epoch, e.event]))).size).toBe(d.eventsRemoved.length);
            for (const e of d.eventsAdded) {
              expect(b.some((x) => x.epoch === e.epoch && x.event === e.event)).toBe(true);
              expect(e).not.toHaveProperty('renamedFrom');
            }
            for (const m of d.moved) {
              const from = (m.kind === 'epoch' ? m.from : m.epoch) ?? '';
              expect(inA(from, m.renamedFrom ?? m.event)).toBe(true);
              expect(m.renamedFrom !== undefined).toBe(!inA(from, m.event));
              expect(bNames.has(m.event)).toBe(true);
              if (m.kind === 'epoch') expect(b.some((x) => x.epoch === m.to && x.event === m.event)).toBe(true);
            }
            seen.pathsAdded += d.pathsAdded.length ? 1 : 0;
            seen.pathsRemoved += d.pathsRemoved.length ? 1 : 0;
            seen.typeChanges += d.typeChanges.length ? 1 : 0;
            seen.kindChanged += d.kindChanged.length ? 1 : 0;
            seen.epochMoved += d.moved.some((m) => m.kind === 'epoch') ? 1 : 0;
            seen.frameMoved += d.moved.some((m) => m.kind === 'frame') ? 1 : 0;
            seen.eventsAdded += d.eventsAdded.length ? 1 : 0;
            seen.eventsRemoved += d.eventsRemoved.length ? 1 : 0;
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(2 * variantPairs.length * sides.length ** 2);
    for (const [list, n] of Object.entries(seen)) expect(n, list).toBeGreaterThan(0);
  }, 30_000);

  test('the rule for next-door epochs', () => {
    expect(neighbourEpochs(ORDER, 'undecided', 'granted')).toBe(true);
    expect(neighbourEpochs(ORDER, 'denied', 'granted')).toBe(true);
    expect(neighbourEpochs(ORDER, 'undecided', 'denied')).toBe(false);
    expect(neighbourEpochs(ORDER, 'undecided', 'undecided')).toBe(false);
    expect(neighbourEpochs(ORDER, 'undecided', 'other')).toBe(false);
    expect(neighbourEpochs(['undecided', 'granted', 'undecided'], 'undecided', 'granted')).toBe(false);
  });

  test('the push kinds are merged when any group on either side has none', () => {
    const noKind: PushGroup = { ...g('undecided', 'e'), kind: undefined };
    expect(kindsMerged([g('undecided', 'e')], [g('undecided', 'e')])).toBe(false);
    expect(kindsMerged([noKind], [g('undecided', 'e')])).toBe(true);
    expect(kindsMerged([g('undecided', 'e')], [noKind])).toBe(true);
  });
});

describe('renamed pairs in diffRuns', () => {
  test('a joined epoch move and a joined kind change carry renamedFrom, and the warning too', () => {
    const a = makeRun();
    const b = makeRun();
    b.consentEpochs.push(epoch(b.run.id, 'granted', 100));
    addPush(a, { event: 'checkout_completed', value: 1 });
    addPush(b, { event: 'purchase', value: 1 }, { t: 150 });
    const moved = diffRuns(a, b).dataLayer!;
    expect(moved.moved).toEqual([expect.objectContaining({ event: 'purchase', renamedFrom: 'checkout_completed', from: 'undecided', to: 'granted' })]);
    const c = makeRun();
    addPush(c, { event: 'purchase' }, { args: ['event', 'purchase', { value: 1 }] });
    const changed = diffRuns(a, c);
    expect(changed.warnings).toEqual(['push kind changed: purchase (renamed from checkout_completed)']);
    expect(changed.dataLayer!.kindChanged[0]).toMatchObject({ renamedFrom: 'checkout_completed' });
  });

  test('two purchase groups of different kinds on one side stay two nodes', () => {
    const a = makeRun();
    const b = makeRun();
    addPush(a, { event: 'purchase', value: 1 });
    addPush(a, { event: 'purchase' }, { args: ['event', 'purchase', { value: 1 }] });
    addPush(b, { event: 'purchase' }, { args: ['event', 'purchase', { value: 1 }] });
    expect(pushGroups(a)).toHaveLength(2);
    const d = diffRuns(a, b);
    expect(d.warnings).toEqual([]);
    expect(d.dataLayer!.kindChanged).toEqual([]);
    expect(d.dataLayer!.eventsRemoved).toEqual([expect.objectContaining({ event: 'purchase', kind: 'object' })]);
  });
});

describe('gcd letters in diffShapes', () => {
  const key = { epoch: 'denied', vendor: 'ga4', event: 'view_product' };
  const denied = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied' };
  const tuple = (over: { gcs?: string; gcd?: string; ids?: string[]; count?: number; analytics?: string } = {}): ShapeTuple => ({
    consent: { ...denied, analytics: over.analytics ?? 'denied', gcs: over.gcs ?? 'G100', gcd: over.gcd ?? '13q3q3q2q5l1' },
    ids: over.ids ?? ['client_id'],
    count: over.count ?? 1,
  });
  const base = (): ShapeKey[] => [{ key, tuples: [tuple({ gcd: '13p3p3p2p5l1' })] }];

  test('a matched gcd-letter pair is listed in gcdLetters and is not drift', () => {
    const d = diffShapes(base(), [{ key, tuples: [tuple()] }]);
    expect(d).toMatchObject({ added: [], removed: [], countChanges: [], drift: false });
    expect(d.gcdLetters).toHaveLength(1);
    expect(JSON.stringify(d.gcdLetters[0])).toContain('13p3p3p2p5l1');
    expect(JSON.stringify(d.gcdLetters[0])).toContain('13q3q3q2q5l1');
    expect(d.gcdLetters[0]!.key).toEqual(key);
  });

  test('a pair with different counts still gives a count change', () => {
    const d = diffShapes(base(), [{ key, tuples: [tuple({ count: 2 })] }]);
    expect(d).toMatchObject({ added: [], removed: [], drift: false });
    expect(d.gcdLetters).toHaveLength(1);
    expect(d.countChanges).toHaveLength(1);
    expect(d.countChanges[0]).toMatchObject({ key, a: 1, b: 2 });
  });

  test('a pair with a lower count is a count change and not drift', () => {
    const d = diffShapes([{ key, tuples: [tuple({ gcd: '13p3p3p2p5l1', count: 2 })] }], [{ key, tuples: [tuple({ count: 1 })] }]);
    expect(d).toMatchObject({ drift: false, removed: [], added: [] });
    expect(d.countChanges).toEqual([expect.objectContaining({ a: 2, b: 1 })]);
    expect(d.gcdLetters).toHaveLength(1);
  });

  test('one of two identical hits that changes its letter is not drift', () => {
    const a = [{ key, tuples: [tuple({ gcd: '13p3p3p2p5l1', count: 2 })] }];
    const b = [{ key, tuples: [tuple({ gcd: '13p3p3p2p5l1' }), tuple()] }];
    const d = diffShapes(a, b);
    expect(d).toMatchObject({ added: [], removed: [], drift: false });
    expect(d.gcdLetters).toHaveLength(1);
    expect(d.countChanges.map((c) => [c.consent.gcd, c.a, c.b])).toEqual([['13p3p3p2p5l1', 2, 1]]);
  });

  const P = '13p3p3p2p5l1';
  const R = '13p3q3q2q5l1';
  const T = '13t3p3p2p5l1';
  const side = (...ts: Array<[string, number] | [string, number, { gcs?: string; ids?: string[] }]>): ShapeKey[] => [
    { key, tuples: ts.map(([gcd, count, o]) => tuple({ gcd, count, ...o })) },
  ];
  const Q = '13q3q3q2q5l1';

  test('shape 1: a split with a count change reports no drift', () => {
    const d = diffShapes(side([P, 2]), side([P, 1], [Q, 3]));
    expect(d).toMatchObject({ added: [], removed: [], drift: false });
    expect(d.gcdLetters).toHaveLength(1);
    expect(d.countChanges.map((c) => [c.consent.gcd, c.a, c.b])).toEqual(expect.arrayContaining([[P, 2, 1], [Q, 2, 3]]));
    expect(d.countChanges).toHaveLength(2);
  });

  test('shape 2: a merge with a count drop reports no drift', () => {
    const d = diffShapes(side([P, 2], [Q, 1]), side([Q, 2]));
    expect(d).toMatchObject({ added: [], removed: [], drift: false });
    expect(d.gcdLetters).toHaveLength(1);
    expect(d.countChanges.map((c) => [c.consent.gcd, c.a, c.b])).toEqual(expect.arrayContaining([[P, 2, 1], [Q, 1, 2]]));
    expect(d.countChanges).toHaveLength(2);
  });

  test('a paired tuple whose count equals the lost tuple count adds no count line', () => {
    const d = diffShapes(side([P, 2]), side([P, 1], [Q, 2]));
    expect(d).toMatchObject({ added: [], removed: [], drift: false });
    expect(d.countChanges.map((c) => [c.consent.gcd, c.a, c.b])).toEqual([[P, 2, 1]]);
  });

  test('the issue literal second example (p x1 and q x1, then q x1) is still drift', () => {
    const d = diffShapes(side([P, 1], [Q, 1]), side([Q, 1]));
    expect(d.drift).toBe(true);
    expect(d.removed).toHaveLength(1);
    expect(d.gcdLetters).toEqual([]);
  });

  test.each([
    ['q first', [[Q, 1], [R, 1]]],
    ['r first', [[R, 1], [Q, 1]]],
  ] as Array<[string, Array<[string, number]>]>)('the related split (p x1, then q x1 and r x1, %s) is a gcd entry and a count change, not drift', (_name, news) => {
    const d = diffShapes(side([P, 1]), side(...news));
    expect(d).toMatchObject({ drift: false, added: [], removed: [] });
    expect(d.gcdLetters).toHaveLength(1);
    expect(d.countChanges).toHaveLength(1);
    const c = d.countChanges[0]!;
    expect([c.a, c.b]).toEqual([1, 2]);
    expect(c.consent.gcd).not.toBe(d.gcdLetters[0]!.b);
  });

  test('a split of p x3 into q x1 and r x1 gives cumulative count lines and no drift', () => {
    const d = diffShapes(side([P, 3]), side([Q, 1], [R, 1]));
    expect(d).toMatchObject({ drift: false, added: [], removed: [] });
    expect(d.countChanges.map((c) => [c.a, c.b])).toEqual([[3, 1], [3, 2]]);
  });

  test('a split is not drift when the gone tuple first pairs with a tuple the run keeps', () => {
    const d = diffShapes(side([P, 1], [R, 1]), side([R, 2], [Q, 1]));
    expect(d).toMatchObject({ drift: false, added: [], removed: [] });
  });

  test('a split is not drift when one new tuple takes a kept surplus hit and a gone tuple', () => {
    const S = '13q3p3p2p5l1';
    const d = diffShapes(side([P, 2], [Q, 1]), side([P, 1], [R, 2], [S, 1]));
    expect(d).toMatchObject({ drift: false, added: [], removed: [] });
  });

  test('each gone tuple is credited only with the hits it gave', () => {
    const S = '13q3p3p2p5l1';
    const d = diffShapes(side([P, 1], [R, 1], [S, 1]), side([S, 3], [Q, 1]));
    expect(d).toMatchObject({ drift: false, added: [], removed: [] });
    expect(d.countChanges.map((c) => [c.consent.gcd, c.a, c.b])).toEqual([[S, 1, 3], [Q, 1, 2]]);
  });

  test.each([
    ['p to t', [T, 3] as [string, number]],
    ['gcs', [Q, 3, { gcs: 'G101' }] as [string, number, { gcs: string }]],
    ['ids', [Q, 3, { ids: [] }] as [string, number, { ids: string[] }]],
  ])('a split whose new tuple differs by %s stays drift', (_name, extra) => {
    const d = diffShapes(side([P, 2]), side([P, 1], extra));
    expect(d.drift).toBe(true);
    expect(d.added).toHaveLength(1);
    expect(d.gcdLetters).toEqual([]);
  });

  test('two hits that merge into one letter are not drift', () => {
    const a = [{ key, tuples: [tuple({ gcd: '13p3p3p2p5l1' }), tuple()] }];
    const b = [{ key, tuples: [tuple({ gcd: '13p3p3p2p5l1', count: 2 })] }];
    const d = diffShapes(a, b);
    expect(d).toMatchObject({ added: [], removed: [], drift: false });
    expect(d.gcdLetters).toHaveLength(1);
  });

  test.each([
    ['gcs', [{ key, tuples: [tuple({ gcs: 'G101' })] }]],
    ['one consent state', [{ key, tuples: [tuple({ analytics: 'granted' })] }]],
    ['ID presence', [{ key, tuples: [tuple({ ids: [] })] }]],
    ['gcd presence', [{ key, tuples: [tuple({ gcd: '' })] }]],
    ['event name', [{ key: { ...key, event: 'add_to_cart' }, tuples: [tuple()] }]],
  ] as Array<[string, ShapeKey[]]>)('a difference in %s stays drift', (_name, run) => {
    const d = diffShapes(base(), run);
    expect(d.drift).toBe(true);
    expect(d.added).toHaveLength(1);
    expect(d.removed).toHaveLength(1);
    expect(d.gcdLetters).toEqual([]);
  });
});

describe('a path that moved epoch', () => {
  const order = ['undecided', 'granted'];
  const value = { path: 'value', types: ['number'] };
  const coupon = { path: 'coupon', types: ['string'] };
  const g = (epoch: string, paths: Array<{ path: string; types: string[] }>, over: Partial<PushGroup> = {}): PushGroup => ({ epoch, event: 'view_item', kind: 'object', frame: 'main', paths, ...over });
  const a = [g('undecided', [value, coupon]), g('granted', [value])];
  const b = [g('undecided', [value]), g('granted', [value, coupon])];
  const move = { event: 'view_item', path: 'coupon', types: ['string'], frame: 'main', pushKind: 'object' };

  test('is one pathsMoved entry in both directions', () => {
    const d = diffPushes(a, b, { epochOrder: order });
    expect(d.pathsMoved).toEqual([{ ...move, from: 'undecided', to: 'granted' }]);
    expect(d.pathsAdded).toEqual([]);
    expect(d.pathsRemoved).toEqual([]);
    const back = diffPushes(b, a, { epochOrder: order });
    expect(back.pathsMoved).toEqual([{ ...move, from: 'granted', to: 'undecided' }]);
    expect(back.pathsAdded).toEqual([]);
    expect(back.pathsRemoved).toEqual([]);
  });

  test('keeps the recorded name of a joined event', () => {
    const joinedA = a.map((x) => ({ ...x, event: 'checkout_completed' }));
    const joinedB = b.map((x) => ({ ...x, event: 'purchase' }));
    const map = parseEventMap(JSON.stringify({ events: { checkout_completed: 'purchase' } }), 'm.json');
    const d = diffPushes(joinedA, joinedB, { epochOrder: order, eventMap: map });
    expect(d.pathsMoved).toEqual([{ ...move, event: 'purchase', renamedFrom: 'checkout_completed', from: 'undecided', to: 'granted' }]);
  });

  test('stays a missing and a new path when the types differ', () => {
    const typed = [b[0]!, g('granted', [value, { path: 'coupon', types: ['number'] }])];
    expect(a[0]!.paths.find((p) => p.path === 'coupon')!.types).toEqual(['string']);
    expect(typed[1]!.paths.find((p) => p.path === 'coupon')!.types).toEqual(['number']);
    const d = diffPushes(a, typed, { epochOrder: order });
    expect(d.pathsMoved).toEqual([]);
    expect(d.pathsRemoved).toEqual([{ epoch: 'undecided', event: 'view_item', kind: 'object', frame: 'main', path: 'coupon', types: ['string'] }]);
    expect(d.pathsAdded).toEqual([{ epoch: 'granted', event: 'view_item', kind: 'object', frame: 'main', path: 'coupon', types: ['number'] }]);
  });

  test('stays a missing and a new path when the epochs are not neighbours', () => {
    const three = ['undecided', 'denied', 'granted'];
    expect(three.indexOf('undecided')).toBeLessThan(three.indexOf('denied'));
    expect(three.indexOf('denied')).toBeLessThan(three.indexOf('granted'));
    const d = diffPushes(a, b, { epochOrder: three });
    expect(d.pathsMoved).toEqual([]);
    expect(d.pathsRemoved.map((p) => p.epoch)).toEqual(['undecided']);
    expect(d.pathsAdded.map((p) => p.epoch)).toEqual(['granted']);
  });

  test.each([
    ['event', { event: 'add_to_cart' }, (x: PushGroup[]) => [x[1]!.event, x[0]!.event], ['add_to_cart', 'view_item']],
    ['push kind', { kind: 'gtag' as const }, (x: PushGroup[]) => [x[1]!.kind, x[0]!.kind], ['gtag', 'object']],
    ['frame', { frame: 'embedded' as const }, (x: PushGroup[]) => [x[1]!.frame, x[0]!.frame], ['embedded', 'main']],
  ])('is not paired when only the %s differs', (_name, over, pick, expected) => {
    const ra = [a[0]!, { ...a[1]!, ...over }];
    const rb = [b[0]!, { ...b[1]!, ...over }];
    expect(pick(ra)).toEqual(expected);
    expect(pick(rb)).toEqual(expected);
    const d = diffPushes(ra, rb, { epochOrder: order });
    expect(d.pathsMoved).toEqual([]);
    expect(d.pathsRemoved.map((p) => [p.path, p.epoch])).toEqual([['coupon', 'undecided']]);
    expect(d.pathsAdded.map((p) => [p.path, p.epoch])).toEqual([['coupon', 'granted']]);
  });

  test('is not paired when only the key path differs', () => {
    const voucher = [b[0]!, g('granted', [value, { path: 'voucher', types: ['string'] }])];
    expect(voucher[1]!.paths.map((p) => p.path)).not.toContain('coupon');
    expect(voucher[1]!.paths.map((p) => p.path)).toContain('voucher');
    const d = diffPushes(a, voucher, { epochOrder: order });
    expect(d.pathsMoved).toEqual([]);
    expect(d.pathsRemoved.map((p) => p.path)).toEqual(['coupon']);
    expect(d.pathsAdded.map((p) => p.path)).toEqual(['voucher']);
  });

  test('alone is not a change, and a real path change next to it is', () => {
    expect(diffPushes(a, b, { epochOrder: order }).changed).toBe(false);
    const extra = [b[0]!, g('granted', [value, coupon, { path: 'extra', types: ['boolean'] }])];
    const d = diffPushes(a, extra, { epochOrder: order });
    expect(d.pathsAdded.map((p) => p.path)).toEqual(['extra']);
    expect(d.changed).toBe(true);
  });

  test('diffRuns adds only dataLayer.pathsMoved to the JSON', () => {
    const run = (withCoupon: 'undecided' | 'granted'): RunRecords => {
      const r = makeRun();
      r.consentEpochs.push(epoch(r.run.id, 'granted', 100));
      addPush(r, { event: 'view_item', value: 1, ...(withCoupon === 'undecided' ? { coupon: 'x' } : {}) }, { t: 10 });
      addPush(r, { event: 'view_item', value: 1, ...(withCoupon === 'granted' ? { coupon: 'x' } : {}) }, { t: 110 });
      return r;
    };
    const result = diffRuns(run('undecided'), run('granted'));
    expect(Object.keys(result).sort()).toEqual(['added', 'changed', 'countMismatches', 'dataLayer', 'flags', 'removed', 'warnings']);
    const d = result.dataLayer!;
    expect(Object.keys(d).sort()).toEqual(['changed', 'classChanges', 'eventsAdded', 'eventsRemoved', 'kindChanged', 'moved', 'pathsAdded', 'pathsMoved', 'pathsRemoved', 'typeChanges']);
    expect(Object.keys(d.pathsMoved[0]!).sort()).toEqual(['event', 'frame', 'from', 'path', 'pushKind', 'to', 'types']);
    for (const empty of [d.eventsAdded, d.eventsRemoved, d.typeChanges, d.moved, d.kindChanged, d.pathsAdded, d.pathsRemoved]) expect(empty).toEqual([]);
  });
});

describe('shownPage', () => {
  test.each([
    ['https://shop.test/products/1?gclid=TEST-x#TEST-y', '/products/1'],
    ['/products/1?gclid=TEST-x', '/products/1'],
    ['/products/1#TEST-y?z', '/products/1'],
    ['products/1?gclid=TEST-x', '(other)'],
    ['?gclid=TEST-x', '(other)'],
    ['/checkout', '/checkout'],
  ])('%s', (page, shown) => {
    expect(shownPage(page)).toBe(shown);
  });

  test('a non-URL page keeps its raw value in the shape key', () => {
    const run = makeRun();
    addHit(run, { page: '/products/1?gclid=TEST-x' });
    expect(hitShape(run, { byPage: true })[0]!.key.page).toBe('/products/1?gclid=TEST-x');
  });
});

test('C140 class changes set changed but type changes take priority', () => {
  const group = (types: string[], classes: ('numeric' | 'gid variant')[]): PushGroup[] => [{ epoch: 'undecided', event: 'purchase', kind: 'object', frame: 'main', paths: [{ path: 'item', types, classes }] }];
  const d = diffPushes(group(['string'], ['gid variant']), group(['string'], ['numeric']));
  expect(d.changed).toBe(true);
  expect(d.classChanges).toEqual([expect.objectContaining({ path: 'item', a: ['gid variant'], b: ['numeric'] })]);
  expect(d.typeChanges).toEqual([]);
  const changedType = diffPushes(group(['string'], ['gid variant']), group(['number'], []));
  expect(changedType.typeChanges).toHaveLength(1);
  expect(changedType.classChanges).toEqual([]);
});

test('C140 differences do not disclose the specified string forms', () => {
  const values = ['gid://shopify/ProductVariant/40000000001', 'gid://shopify/Product/1234567890', 'gid://shopify/Collection/1', '550e8400-e29b-41d4-a716-446655440000', 'a'.repeat(64), 'fake.person@example.test', 'https://shop.example/p', '2026-12-17', '2026-12-17T10:00:00Z', 'USD', '40000000001', '-10.50', '+45 20 00 00 00', 'sku-1'];
  const left = makeRun();
  const right = makeRun();
  values.forEach((value, i) => { addPush(left, { event: 'purchase', [`field${i}`]: value }); addPush(right, { event: 'purchase', [`field${i}`]: '' }); });
  const result = diffPushes(pushGroups(left), pushGroups(right));
  expect(result.changed).toBe(true);
  expect(result.classChanges.length).toBeGreaterThan(0);
  const output = JSON.stringify(result);
  for (const value of values) expect(output).not.toContain(value);
});

test('C140 root event mapping ignores the synthetic event class', () => {
  const a = makeRun();
  const b = makeRun();
  addPush(a, { event: 'purchase' }, { args: ['event', 'purchase', { currency: 'USD' }] });
  addPush(b, { event: 'purchase', ecommerce: { currency: 'USD' } });
  const map = parseEventMap('{"paths":{"purchase":{".":"ecommerce"}}}', 'm.json');
  const current = pushGroups(b);
  expect(current[0]!.paths.find((p) => p.path === 'event')?.classes).toEqual(['text']);
  const diff = diffPushes(pushGroups(a), current, { eventMap: map });
  expect(diff.classChanges).toEqual([]);
  expect(diff.changed).toBe(false);
});
