import { newId, type ConsentEpoch, type ConsentState, type DataLayerEvent, type Hit, type Request, type Step } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { consentModeOrder, notJudgedNote, type ConsentModeOrder } from './consent-mode-order.ts';
import { epochForHit, evaluate } from './evaluate.ts';
import { buildEpochs } from '../../consent/src/epochs.ts';
import { parseScenario, ScenarioError, type ConsentModeExpectation } from './scenario.ts';

const runId = newId('run');
const TID = 'G-PWTEST0001';

const MAIN = { main: true, n: 0 };
const SUB = { main: false, n: 1 };

const all = (v: 'granted' | 'denied' | 'unknown'): ConsentState => ({ analytics: v, ads: v, adUserData: v, adPersonalization: v });
const signals = (v: 'granted' | 'denied') => ({ ad_storage: v, analytics_storage: v, ad_user_data: v, ad_personalization: v });

function push(t: number, args: unknown[], over: Partial<DataLayerEvent> = {}): DataLayerEvent {
  return { type: 'dataLayerEvent', id: newId('dataLayerEvent'), runId, stepId: null, t, event: null, gtmUniqueEventId: null, args, isConsentCommand: false, frame: MAIN, ...over };
}

const config = (t: number, over: Partial<DataLayerEvent> = {}) => push(t, ['config', TID], over);
const dflt = (t: number, over: Partial<DataLayerEvent> = {}, body: Record<string, unknown> = signals('denied')) => push(t, ['consent', 'default', body], over);
const update = (t: number, over: Partial<DataLayerEvent> = {}, body: Record<string, unknown> = signals('granted')) => push(t, ['consent', 'update', body], over);

function hit(t: number, consent: Partial<ConsentState> = {}, over: Partial<Hit> & { gcd?: string } = {}): Hit {
  const { gcd, ...rest } = over;
  return {
    type: 'hit', id: newId('hit'), runId, stepId: null, requestId: 'req_none', t, vendor: 'ga4', event: 'page_view',
    consent: { ...all('unknown'), ...consent, raw: gcd ? { gcd } : {} },
    ids: {}, page: 'http://localhost:3000/', transport: 'image', params: { tid: TID }, ...rest,
  };
}

function epoch(over: Partial<ConsentEpoch> & Pick<ConsentEpoch, 'startT' | 'label'>): ConsentEpoch {
  return { type: 'consentEpoch', id: newId('consentEpoch'), runId, endT: null, source: 'banner', state: all('unknown'), ...over };
}

/** An undecided epoch that ends at `at`, then the decision. */
function decision(at: number, action: 'accept' | 'reject', over: Partial<ConsentEpoch> = {}): ConsentEpoch[] {
  const v = action === 'accept' ? 'granted' : 'denied';
  return [
    epoch({ startT: 0, endT: at, label: 'undecided', source: 'start', state: all('denied') }),
    epoch({ startT: at, label: v, state: all(v), ...over }),
  ];
}

interface Run {
  dataLayer?: DataLayerEvent[];
  hits?: Hit[];
  epochs?: ConsentEpoch[];
  expected?: ConsentModeExpectation;
}

function judge({ dataLayer = [], hits = [], epochs = [epoch({ startT: 0, label: 'undecided', source: 'start' })], expected }: Run): ConsentModeOrder | undefined {
  return consentModeOrder({ dataLayer, hits, epochs, epochAt: (t) => epochForHit(epochs, t, 50), expected });
}

const must = (r: ConsentModeOrder | undefined): ConsentModeOrder => {
  expect(r).toBeDefined();
  return r!;
};

describe('queue order', () => {
  test('a config command and then a default warns with the frame kind, the layer and both push IDs', () => {
    const c = config(10);
    const d = dflt(20);
    const r = must(judge({ dataLayer: [c, d] }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('main frame dataLayer');
    expect(r.evidence).toEqual([c.id, d.id]);
  });

  test('a default before config passes', () => {
    const r = must(judge({ dataLayer: [dflt(10), config(20)] }));
    expect(r.pass).toBe(true);
    expect(r.evidence).toEqual([]);
  });

  test('the arguments-like object form of the default counts', () => {
    const c = config(10);
    const d = push(20, [{ 0: 'consent', 1: 'default', 2: signals('denied') }]);
    expect(d.args[0]).not.toBeInstanceOf(Array);
    const r = must(judge({ dataLayer: [c, d] }));
    expect(r.pass).toBe(false);
    expect(r.evidence).toEqual([c.id, d.id]);
  });

  test('the arguments-like object form of config counts', () => {
    const c = push(10, [{ 0: 'config', 1: TID }]);
    const r = must(judge({ dataLayer: [c, dflt(20)] }));
    expect(r.pass).toBe(false);
  });

  test('gtm.js and then a default, with no config, passes and says order was not judged', () => {
    const gtm = push(5, [{ event: 'gtm.js', 'gtm.start': 5 }], { event: 'gtm.js' });
    const d = dflt(10);
    const hits = [hit(30, {}, { gcd: '13r3r3r3r5' })];
    const dataLayer = [gtm, d];
    expect(dataLayer.findIndex((e) => e.event === 'gtm.js')).toBeLessThan(dataLayer.indexOf(d));
    expect(dataLayer.some((e) => e.args[0] === 'config')).toBe(false);
    expect(hits[0]!.consent.raw.gcd).toBeDefined();
    const r = must(judge({ dataLayer, hits }));
    expect(r.pass).toBe(true);
    expect(r.message).toContain('order was not judged');
    expect(r.message).toContain('gtm.js came before the default');
  });
});

describe('queues of one frame and one layer', () => {
  test('a main frame with the default first and a sub frame with it late names only the sub frame', () => {
    const r = must(judge({ dataLayer: [dflt(10), config(20), config(30, { frame: SUB }), dflt(40, { frame: SUB })] }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('sub frame');
    expect(r.message).not.toContain('main frame');
  });

  test('two layers of one frame are judged apart', () => {
    const r = must(judge({ dataLayer: [dflt(10), config(20), config(30, { layer: 'myLayer' }), dflt(40, { layer: 'myLayer' })] }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('myLayer');
    expect(r.message).not.toContain('dataLayer');
  });

  test('a config in one frame is not paired with a default in another', () => {
    const lateInOneFrame = [config(10), dflt(20)];
    expect(must(judge({ dataLayer: lateInOneFrame })).pass).toBe(false);
    const c = config(10);
    const d = dflt(20, { frame: SUB });
    expect(c.frame!.main).toBe(true);
    expect(d.frame!.main).toBe(false);
    const r = must(judge({ dataLayer: [c, d] }));
    expect(r.message).not.toContain('after the first config');
    expect(r.pass).toBe(true);
  });

  test('a config in one layer is not paired with a default in another', () => {
    expect(must(judge({ dataLayer: [config(10), dflt(20)] })).pass).toBe(false);
    const c = config(10);
    const d = dflt(20, { layer: 'myLayer' });
    expect(c.layer).not.toBe(d.layer);
    const r = must(judge({ dataLayer: [c, d] }));
    expect(r.message).not.toContain('after the first config');
    expect(r.pass).toBe(true);
  });
});

describe('later documents', () => {
  const step = (t: number): Step => ({ type: 'step', id: newId('step'), runId, index: 1, label: 'visit-2', startedAt: t, endedAt: t + 5 });
  const documentRequest = (t: number): Request =>
    ({ type: 'request', id: newId('request'), runId, stepId: null, t, method: 'GET', url: 'http://localhost:3000/second', resourceType: 'document', frame: { main: true, n: 0 } }) as unknown as Request;

  function twoDocuments(second: (t: number) => DataLayerEvent[]) {
    const first = [dflt(10), config(20)];
    const later = second(100);
    const records = [...first, step(60), documentRequest(61), ...later];
    const between = records.filter((r) => r.type === 'step' || r.type === 'request');
    expect(between).toHaveLength(2);
    expect(between.every((r) => ('startedAt' in r ? r.startedAt : r.t) > 20 && ('startedAt' in r ? r.startedAt : r.t) < 100)).toBe(true);
    expect([...first, ...later].every((e) => e.frame!.main && layerOf(e) === 'dataLayer')).toBe(true);
    return [...first, ...later];
  }
  const layerOf = (e: DataLayerEvent) => e.layer ?? 'dataLayer';

  test('default, config, then default, config passes', () => {
    const r = must(judge({ dataLayer: twoDocuments((t) => [dflt(t), config(t + 10)]) }));
    expect(r.pass).toBe(true);
  });

  test('default, config, then config, default passes: only the first default and the first config are judged', () => {
    const r = must(judge({ dataLayer: twoDocuments((t) => [config(t), dflt(t + 10)]) }));
    expect(r.pass).toBe(true);
  });
});

describe('update gap', () => {
  const dataLayer = (updateT: number, over: Partial<DataLayerEvent> = {}) => [dflt(100), config(110), update(updateT, over)];
  const epochs = [...decision(1000, 'accept')];
  const slow = () => hit(1100, { analytics: 'denied' }, { gcd: '13p3p3p3p5' });

  test('a hit between the decision and the update warns with the hit ID', () => {
    const h = slow();
    const u = update(1300);
    const r = must(judge({ dataLayer: [dflt(100), config(110), u], hits: [h], epochs }));
    expect(h.t).toBeGreaterThan(epochs[1]!.startT);
    expect(h.t).toBeLessThan(u.t);
    expect(r.pass).toBe(false);
    expect(r.evidence).toContain(h.id);
    expect(r.message).toContain('sent after the decision and before the update');
    expect(r.message).toContain('analytics_storage');
  });

  test('a hit inside the click, between decisionT and startT, warns and says it in the singular', () => {
    const eps = decision(1150, 'accept', { decisionT: 1100 });
    const h = hit(1120, { analytics: 'denied' }, { gcd: '13p3p3p3p5' });
    const r = must(judge({ dataLayer: dataLayer(1700), hits: [h], epochs: eps }));
    expect(r.pass).toBe(false);
    expect(r.evidence).toContain(h.id);
    expect(r.message).toContain('1 Google hit was sent');
    expect(r.message).toContain(' and says analytics_storage denied');
  });

  test('a hit at exactly decisionT counts', () => {
    const eps = decision(1150, 'accept', { decisionT: 1100 });
    const r = must(judge({ dataLayer: dataLayer(1700), hits: [hit(1100, { analytics: 'denied' }, { gcd: '13p3p3p3p5' })], epochs: eps }));
    expect(r.pass).toBe(false);
  });

  test('two hits agree in number', () => {
    const r = must(judge({ dataLayer: dataLayer(1700), hits: [hit(1200, { analytics: 'denied' }, { gcd: '13p3p3p3p5' }), hit(1210, { analytics: 'denied' }, { gcd: '13p3p3p3p5' })], epochs: decision(1150, 'accept', { decisionT: 1100 }) }));
    expect(r.message).toContain('2 Google hits were sent');
    expect(r.message).toContain(' and say analytics_storage denied');
  });

  test('the state-after-decision message reads An accept and A reject', () => {
    const acc = must(judge({ dataLayer: dataLayer(1700), epochs: decision(1150, 'accept'), expected: { accept: ['analytics_storage'] } }));
    expect(acc.message).toContain('An accept should grant analytics_storage');
    const keep = { ...signals('denied'), ad_storage: 'granted' };
    const rej = must(judge({ dataLayer: [dflt(100, {}, signals('granted')), config(110), update(1700, {}, keep)], epochs: decision(1150, 'reject'), expected: { default: 'granted' } }));
    expect(rej.message).toContain('A reject should deny all four signals');
  });

  test('a hit before decisionT does not warn', () => {
    const eps = decision(1150, 'accept', { decisionT: 1100 });
    const h = hit(1099, { analytics: 'denied' }, { gcd: '13p3p3p3p5' });
    const u = update(1700);
    expect(h.t).toBeLessThan(eps[1]!.decisionT!);
    expect(u.args[0]).toBe('consent');
    expect(must(judge({ dataLayer: [dflt(100), config(110), u], hits: [h], epochs: eps })).pass).toBe(true);
  });

  test('a non-Google hit in the click window does not warn', () => {
    const eps = decision(1150, 'accept', { decisionT: 1100 });
    const h = hit(1120, { analytics: 'denied' }, { vendor: 'meta' });
    const u = update(1700);
    expect(h.vendor).toBe('meta');
    expect(h.t).toBeGreaterThanOrEqual(eps[1]!.decisionT!);
    expect(h.t).toBeLessThan(eps[1]!.startT);
    expect(u.args[0]).toBe('consent');
    expect(must(judge({ dataLayer: [dflt(100), config(110), u], hits: [h], epochs: eps })).pass).toBe(true);
  });

  test('an epoch without decisionT counts only hits at or after startT', () => {
    const eps = decision(1150, 'accept');
    const h = hit(1120, { analytics: 'denied' }, { gcd: '13p3p3p3p5' });
    const u = update(1700);
    expect(eps[1]!.decisionT).toBeUndefined();
    expect(h.t).toBeLessThan(eps[1]!.startT);
    expect(u.args[0]).toBe('consent');
    expect(must(judge({ dataLayer: [dflt(100), config(110), u], hits: [h], epochs: eps })).pass).toBe(true);
  });

  test('the same hit after the update does not warn', () => {
    const h = { ...slow(), t: 1400 };
    const u = update(1300);
    expect(u.t).toBeLessThan(h.t);
    const r = must(judge({ dataLayer: [dflt(100), config(110), u], hits: [h], epochs }));
    expect(r.pass).toBe(true);
  });

  test('a hit that already says granted does not warn', () => {
    const h = hit(1100, { analytics: 'granted', ads: 'granted' }, { gcd: '13r3r3r3r5' });
    const u = update(1300);
    expect(h.t).toBeLessThan(u.t);
    expect(must(judge({ dataLayer: [dflt(100), config(110), u], hits: [h], epochs })).pass).toBe(true);
  });

  test('an update pushed only in a sub frame is not the update of the main frame', () => {
    const h = slow();
    const u = update(1300, { frame: SUB });
    expect(u.frame!.main).toBe(false);
    expect(h.t).toBeLessThan(u.t);
    const r = must(judge({ dataLayer: [dflt(100), config(110), u], hits: [h], epochs }));
    expect(r.pass).toBe(true);
    expect(r.message).not.toContain('before the update');
  });

  test('an accept with a default pushed and no update push passes and says the update was not in the dataLayer', () => {
    const d = dflt(100);
    const dl = [d, config(110)];
    expect(dl.some((e) => consentUpdate(e))).toBe(false);
    const r = must(judge({ dataLayer: dl, epochs }));
    expect(r.pass).toBe(true);
    expect(r.message).toContain('update was not in the dataLayer');
  });

  test('a hit of another vendor in the same place does not warn', () => {
    const h = hit(1100, { analytics: 'denied' }, { vendor: 'meta' });
    const u = update(1300);
    expect(h.vendor).toBe('meta');
    expect(h.t).toBeGreaterThan(epochs[1]!.startT);
    expect(h.t).toBeLessThan(u.t);
    expect(must(judge({ dataLayer: [dflt(100), config(110), u], hits: [h], epochs })).pass).toBe(true);
    expect(dataLayer(1300)).toHaveLength(3);
  });

  function consentUpdate(e: DataLayerEvent) {
    return e.args[0] === 'consent' && e.args[1] === 'update';
  }
});

describe('the expected default', () => {
  const grantsAds = { ad_storage: 'granted', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };

  test('a later document default granting all does not cause a mismatch', () => {
    const later = dflt(3000, {}, signals('granted'));
    const u = update(1001);
    expect(later.t).toBeGreaterThan(u.t);
    const r = judge({ dataLayer: [dflt(10), u, later], epochs: decision(1000, 'accept'), expected: { default: 'denied' } });
    expect(r?.message ?? '').not.toContain('expected denied');
  });

  test('a later document default denying all does not hide a mismatch', () => {
    const later = dflt(3000, {}, signals('denied'));
    const u = update(1001);
    expect(later.t).toBeGreaterThan(u.t);
    const r = must(judge({ dataLayer: [dflt(10, {}, grantsAds), u, later], epochs: decision(1000, 'accept'), expected: { default: 'denied' } }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage');
  });

  const only = (name: string) => ({ ...signals('denied'), [name]: 'granted' });
  const noDecision = { expected: { default: 'denied' as const } };

  test('with no decision, a first default granting ad_storage warns, also when a later default denies all', () => {
    const first = dflt(10, {}, grantsAds);
    const later = dflt(3000);
    const dataLayer = [first, config(20), later, config(3010)];
    expect(dataLayer.some((e) => e.args[1] === 'update')).toBe(false);
    const r = must(judge({ dataLayer, ...noDecision }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage is granted, expected denied');
    expect(r.evidence).toContain(first.id);
    expect(r.evidence).not.toContain(later.id);
  });

  test('two mismatching defaults are both reported', () => {
    const a = dflt(10, {}, only('ad_storage'));
    const b = dflt(20, {}, only('analytics_storage'));
    const r = must(judge({ dataLayer: [a, b], ...noDecision }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage');
    expect(r.message).toContain('analytics_storage');
    expect(r.evidence).toEqual(expect.arrayContaining([a.id, b.id]));
  });

  test('a later mismatching default warns when the first one matches', () => {
    const a = dflt(10);
    const b = dflt(3000, {}, only('ad_storage'));
    const r = must(judge({ dataLayer: [a, b], ...noDecision }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage');
    expect(r.evidence).toContain(b.id);
    expect(r.evidence).not.toContain(a.id);
  });

  test('a default after the first update push is left unjudged', () => {
    const b = dflt(3000, {}, only('ad_storage'));
    const u = update(500, {}, signals('denied'));
    expect(b.t).toBeGreaterThan(u.t);
    const r = must(judge({ dataLayer: [dflt(10), u, b], ...noDecision }));
    expect(r.message).not.toContain('ad_storage');
    expect(r.evidence ?? []).not.toContain(b.id);
  });

  test('a main frame default that grants ad_storage warns and names it', () => {
    const d = dflt(10, {}, grantsAds);
    const r = must(judge({ dataLayer: [d, config(20)], expected: { default: 'denied' } }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage');
    expect(r.message).not.toContain('analytics_storage');
    expect(r.evidence).toEqual([d.id]);
  });

  test('a mapping states only the signals it names', () => {
    const d = dflt(10, {}, grantsAds);
    expect(must(judge({ dataLayer: [d, config(20)], expected: { default: { analytics_storage: 'denied' } } })).pass).toBe(true);
  });

  test('a region with only a global default warns', () => {
    const r = must(judge({ dataLayer: [dflt(10), config(20)], expected: { region: ['DK'] } }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('DK');
  });

  test('a region default pushed for the same codes passes, in any order of the codes', () => {
    const d = dflt(10, {}, { ...signals('denied'), region: ['US-CA', 'DK'] });
    const r = must(judge({ dataLayer: [d, config(20)], expected: { region: ['DK', 'US-CA'] } }));
    expect(r.pass).toBe(true);
  });

  test('a default pushed only in a sub frame is not compared', () => {
    const d = dflt(10, { frame: SUB }, grantsAds);
    expect(d.frame!.main).toBe(false);
    const r = must(judge({ dataLayer: [d, config(20, { frame: SUB })], expected: { default: 'denied' } }));
    expect(r.message).not.toContain('ad_storage');
    expect(r.pass).toBe(true);
  });
});

describe('mode', () => {
  const epochs = decision(1000, 'accept');
  const early = (consent: Partial<ConsentState> = {}) => hit(500, consent, { gcd: '13p3p3p3p5' });

  test('basic warns on a Google hit in the undecided epoch', () => {
    const h = early(all('denied'));
    expect(epochs[0]!.endT).toBe(1000);
    expect(epochAtUndecided(h.t)).toBe(true);
    const r = must(judge({ hits: [h], epochs, expected: { mode: 'basic' } }));
    expect(r.pass).toBe(false);
    expect(r.evidence).toEqual([h.id]);
  });

  test('advanced passes when the hit shows the denied default', () => {
    const r = must(judge({ hits: [early(all('denied'))], epochs, expected: { mode: 'advanced', default: 'denied' } }));
    expect(r.pass).toBe(true);
  });

  test('advanced warns when the hit grants a signal the default denies', () => {
    const h = early({ ...all('denied'), ads: 'granted' });
    const r = must(judge({ hits: [h], epochs, expected: { mode: 'advanced', default: 'denied' } }));
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage');
    expect(r.evidence).toEqual([h.id]);
  });

  test('a hit of another vendor in the undecided epoch is not reported', () => {
    const h = hit(500, all('denied'), { vendor: 'meta' });
    expect(h.vendor).toBe('meta');
    expect(epochAtUndecided(h.t)).toBe(true);
    expect(must(judge({ hits: [h], epochs, expected: { mode: 'basic' } })).pass).toBe(true);
  });

  test('basic with a banner action and no consent push still warns for a Google hit before it', () => {
    const h = early();
    const dl: DataLayerEvent[] = [];
    expect(dl.some((e) => e.isConsentCommand)).toBe(false);
    const r = must(judge({ dataLayer: dl, hits: [h], epochs, expected: { mode: 'basic' } }));
    expect(r.pass).toBe(false);
    expect(r.evidence).toEqual([h.id]);
  });

  test.each(['basic', 'advanced'] as const)('mode %s with no end to the undecided epoch passes and says the decision was not seen', (mode) => {
    const open = [epoch({ startT: 0, label: 'undecided', source: 'start', state: all('denied') })];
    const h = early(all('denied'));
    const noUpdate = judge({ dataLayer: [dflt(10, {}, signals('denied')), config(20)], hits: [h], epochs: open, expected: { mode } });
    expect(must(noUpdate).pass).toBe(true);
    expect(noUpdate!.message).toContain('decision was not seen');
    const denying = update(300, {}, signals('denied'));
    expect(denying.args[2]).toEqual(signals('denied'));
    const keepsDenied = judge({ dataLayer: [dflt(10, {}, signals('denied')), config(20), denying], hits: [h], epochs: open, expected: { mode } });
    expect(must(keepsDenied).pass).toBe(true);
    expect(keepsDenied!.message).toContain('decision was not seen');
  });

  function epochAtUndecided(t: number): boolean {
    return epochForHit(epochs, t, 50)?.label === 'undecided';
  }
});

describe('the state after an accept or a reject', () => {
  test('an accept that grants a signal outside the accept list warns and names it', () => {
    const u = update(1300, {}, { analytics_storage: 'granted', ad_storage: 'granted' });
    const r = must(
      judge({
        dataLayer: [dflt(100, {}, signals('denied')), config(110), u],
        epochs: decision(1000, 'accept', { state: { ...all('denied'), analytics: 'granted', ads: 'granted' } }),
        expected: { accept: ['analytics_storage'] },
      }),
    );
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage');
    expect(r.message).not.toContain('analytics_storage is');
    expect(r.evidence).toContain(u.id);
  });

  test('a default pushed in the same tick as the update is the baseline for the signals the accept leaves alone', () => {
    const r = must(
      judge({
        dataLayer: [update(1000, {}, { analytics_storage: 'granted', ad_storage: 'granted' }), dflt(1000, {}, signals('denied'))],
        epochs: decision(1000, 'accept', { state: { ...all('denied'), analytics: 'granted', ads: 'granted' } }),
        expected: { accept: ['analytics_storage'] },
      }),
    );
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage');
  });

  test('an accept that grants exactly the accept list passes', () => {
    const r = must(
      judge({
        dataLayer: [dflt(100, {}, signals('denied')), config(110), update(1300, {}, { analytics_storage: 'granted' })],
        epochs: decision(1000, 'accept', { state: { ...all('denied'), analytics: 'granted' } }),
        expected: { accept: ['analytics_storage'] },
      }),
    );
    expect(r.pass).toBe(true);
  });

  test('a reject with no update push passes when the default denies all four', () => {
    const dl: DataLayerEvent[] = [];
    expect(dl.some((e) => e.args[1] === 'update')).toBe(false);
    const r = must(judge({ dataLayer: dl, epochs: decision(1000, 'reject'), expected: { default: 'denied' } }));
    expect(r.pass).toBe(true);
    expect(r.message).toMatch(/^no update was needed: the default denies all four; no main-frame default was in the dataLayer before the first decision/);
  });

  test('with a granted default, a reject whose update denies all four passes', () => {
    const r = must(
      judge({
        dataLayer: [dflt(100, {}, signals('granted')), config(110), update(1300, {}, signals('denied'))],
        epochs: decision(1000, 'reject'),
        expected: { default: 'granted' },
      }),
    );
    expect(r.pass).toBe(true);
  });

  test('with a granted default, a reject whose update keeps ad_storage granted warns and names it', () => {
    const r = must(
      judge({
        dataLayer: [dflt(100, {}, signals('granted')), config(110), update(1300, {}, { analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' })],
        epochs: decision(1000, 'reject'),
        expected: { default: 'granted' },
      }),
    );
    expect(r.pass).toBe(false);
    expect(r.message).toContain('ad_storage');
  });

  test('an accept with a default pushed and no update push passes, says so, and does not say the accept failed', () => {
    const dl = [dflt(100, {}, signals('denied'))];
    const epochs = decision(1000, 'accept');
    expect(epochs[1]!.label).toBe('granted');
    expect(dl.some((e) => e.args[1] === 'update')).toBe(false);
    const r = must(judge({ dataLayer: dl, epochs, expected: { accept: ['analytics_storage'] } }));
    expect(r.pass).toBe(true);
    expect(r.message).toContain('update was not in the dataLayer');
    expect(r.message).not.toMatch(/fail/i);
  });
});

describe('a default that is not in the dataLayer', () => {
  const hits = () => [hit(30, all('denied'), { gcd: '11p1p1p1p5' })];

  test('with the option set, hits that show a default pass and say it was set outside the dataLayer', () => {
    const h = hits();
    expect(h[0]!.consent.raw.gcd).toBe('11p1p1p1p5');
    const r = must(judge({ hits: h, expected: { default: 'denied' } }));
    expect(r.pass).toBe(true);
    expect(r.message).toContain('default was set outside the dataLayer');
    expect(r.message).toContain('the order was not judged');
  });

  test('without the option the same run has no result', () => {
    const h = hits();
    expect(h.length).toBeGreaterThan(0);
    expect(judge({ hits: h })).toBeUndefined();
  });
});

describe('what has nothing to judge', () => {
  test('Google hits and no consent push give no result', () => {
    const hits = [hit(10, {}, { gcd: '13r3r3r3r5' }), hit(20, {}, { vendor: 'google-ads' })];
    const dl = [config(5), push(6, [{ event: 'gtm.js' }])];
    expect(hits.every((h) => h.vendor === 'ga4' || h.vendor === 'google-ads')).toBe(true);
    expect(dl.some((e) => e.args[0] === 'consent')).toBe(false);
    expect(judge({ dataLayer: dl, hits })).toBeUndefined();
  });

  test('a consent update with no default gives no result', () => {
    expect(judge({ dataLayer: [update(10)] })).toBeUndefined();
  });
});

describe('options.consentMode in a scenario', () => {
  const parse = (body: string) => parseScenario(`start: /x\noptions:\n  consentMode:${body}\n`);
  const issues = (body: string): string => {
    try {
      parse(body);
    } catch (e) {
      expect(e).toBeInstanceOf(ScenarioError);
      return (e as ScenarioError).message;
    }
    throw new Error('expected a ScenarioError');
  };

  test.each([
    ['not a mapping', ' basic', 'options.consentMode'],
    ['no key', ' {}', 'options.consentMode'],
    ['an unknown key', ' { foo: 1 }', 'foo'],
    ['a bad mode', ' { mode: hybrid }', 'consentMode.mode'],
    ['a bad default', ' { default: maybe }', 'consentMode.default'],
    ['an unknown signal in default', ' { default: { functionality_storage: denied } }', 'consentMode.default'],
    ['a bad value in default', ' { default: { ad_storage: yes } }', 'consentMode.default'],
    ['an unknown signal in accept', ' { accept: [security_storage] }', 'consentMode.accept'],
    ['a region that is not a code', ' { region: [denmark] }', 'consentMode.region'],
    ['21 regions', ` { region: [${Array.from({ length: 21 }, (_, i) => `D${String.fromCharCode(65 + (i % 26))}`).join(', ')}] }`, 'consentMode.region'],
  ])('%s is a scenario error that names the key', (_, body, key) => {
    expect(issues(body)).toContain(key);
  });

  test('a bad mode names both allowed forms', () => {
    const message = issues(' { mode: hybrid }');
    expect(message).toContain('basic');
    expect(message).toContain('advanced');
  });

  test('a valid mapping with all four keys parses', () => {
    const scenario = parse(' { mode: advanced, default: denied, accept: [analytics_storage], region: [DK, US-CA] }');
    expect(scenario.options.consentMode).toEqual({ mode: 'advanced', default: 'denied', accept: ['analytics_storage'], region: ['DK', 'US-CA'] });
  });

  test('a default mapping of the four signals parses', () => {
    const scenario = parse(' { default: { ad_storage: granted, analytics_storage: denied, ad_user_data: denied, ad_personalization: denied } }');
    expect(scenario.options.consentMode?.default).toEqual({ ad_storage: 'granted', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  });

  test('consentModeOrder is a builtin name that takes a severity', () => {
    const scenario = parseScenario('start: /x\noptions:\n  builtins: { consentModeOrder: fail }\n');
    expect(scenario.options.builtins).toEqual({ consentModeOrder: 'fail' });
  });
});

test('a planted value in an extra key of a consent push is not in the result', () => {
  const token = 'PWLEAK-M100-TOKEN';
  const d = dflt(20, {}, { ...signals('denied'), pw_note: token });
  expect(JSON.stringify(d.args)).toContain(token);
  const r = must(judge({ dataLayer: [config(10), d], expected: { default: 'denied' } }));
  expect(r.pass).toBe(false);
  expect(JSON.stringify(r)).not.toContain(token);
});

describe('through evaluate', () => {
  const ORDER = 'builtin: consentModeOrder';
  const serverRequest = (id: string, t: number): Request =>
    ({ type: 'request', id, runId, stepId: null, t, method: 'GET', url: 'https://sgtm.example.com/g/collect', resourceType: 'image', frameUrl: 'http://localhost:3000/', initiator: null, headers: {}, postData: null, outcome: 'stubbed', captured: 'serverContainer' }) as unknown as Request;
  type Records = Parameters<typeof evaluate>[0];
  const run = (records: unknown[], yaml = 'start: /') => evaluate(records as Records, parseScenario(yaml)).filter((r) => r.expectation === ORDER);

  test('a default pushed only in a sub frame, with no option, still adds one consentModeOrder result', () => {
    const d = dflt(10, { frame: SUB });
    const scenario = parseScenario('start: /');
    const dataLayer = [d, config(20, { frame: SUB })];
    expect(dataLayer.some((e) => e.frame!.main && e.args[0] === 'consent')).toBe(false);
    expect(scenario.options.consentMode).toBeUndefined();
    const results = run([...dataLayer, hit(30, {}, { gcd: '13r3r3r3r5' })]);
    expect(results).toHaveLength(1);
  });

  const epochs = decision(1000, 'accept');
  const slowHit = (over: Partial<Hit> = {}) => hit(1100, { analytics: 'denied' }, { gcd: '13p3p3p3p5', ...over });

  test('an update-gap hit captured from the server container does not warn', () => {
    const requestId = 'req_server_1';
    const h = slowHit({ requestId });
    const req = serverRequest(requestId, 1100);
    const u = update(1300);
    expect(req.captured).toBe('serverContainer');
    expect(h.t).toBeGreaterThan(epochs[1]!.startT);
    expect(h.t).toBeLessThan(u.t);
    const results = run([...epochs, dflt(100), config(110), u, req, h]);
    expect(results.some((r) => !r.pass)).toBe(false);
    expect(results.flatMap((r) => r.evidence)).not.toContain(h.id);
  });

  test('a mode hit captured from the server container is not reported', () => {
    const requestId = 'req_server_2';
    const h = hit(500, all('denied'), { gcd: '13p3p3p3p5', requestId });
    const req = serverRequest(requestId, 500);
    expect(req.captured).toBe('serverContainer');
    expect(epochForHit(epochs, h.t, 50)?.label).toBe('undecided');
    const results = run([...epochs, req, h], 'start: /\noptions:\n  consentMode: { mode: basic }');
    expect(results.some((r) => !r.pass)).toBe(false);
    expect(results.flatMap((r) => r.evidence)).not.toContain(h.id);
  });
});

describe('the expected default and region, by frame and document', () => {
  const grantsAds = { ad_storage: 'granted', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };

  test('a global default with a region list is not compared with default', () => {
    const d = dflt(10, {}, { ...grantsAds, region: ['DK'] });
    expect(d.args[2]).toMatchObject({ region: ['DK'], ad_storage: 'granted' });
    const r = judge({ dataLayer: [d, config(20)], expected: { default: 'denied' } });
    expect(r?.message ?? '').not.toContain('ad_storage');
    expect(r?.evidence ?? []).not.toContain(d.id);
  });

  test('the union of the main frame region defaults covers the region codes', () => {
    const dk = dflt(20, {}, { ...signals('denied'), region: ['DK'] });
    const ca = dflt(30, {}, { ...signals('denied'), region: ['US-CA'] });
    expect((dk.args[2] as { region: string[] }).region).toHaveLength(1);
    expect((ca.args[2] as { region: string[] }).region).toHaveLength(1);
    const r = must(judge({ dataLayer: [dflt(10), dk, ca, config(40)], expected: { region: ['DK', 'US-CA'] } }));
    expect(r.pass).toBe(true);
  });

  test('a region default pushed only in a sub frame does not cover the region', () => {
    const dk = dflt(20, { frame: SUB }, { ...signals('denied'), region: ['DK'] });
    expect(dk.frame!.main).toBe(false);
    const r = must(judge({ dataLayer: [dflt(10), dk, config(40)], expected: { region: ['DK'] } }));
    expect(r.pass).toBe(false);
  });

  test('a region pushed on the first page covers a second page with only a global default', () => {
    const dk = dflt(10, {}, { ...signals('denied'), region: ['DK'] });
    const second = [dflt(200), config(210)];
    const boundary: Step = { type: 'step', id: newId('step'), runId, index: 1, label: 'visit-2', startedAt: 100, endedAt: 105 };
    expect(dk.t).toBeLessThan(boundary.startedAt);
    expect(second.every((e) => e.t > boundary.endedAt!)).toBe(true);
    expect(second.some((e) => (e.args[2] as { region?: string[] } | undefined)?.region !== undefined)).toBe(false);
    const r = must(judge({ dataLayer: [dk, config(20), ...second], expected: { region: ['DK'] } }));
    expect(r.pass).toBe(true);
  });
});

describe('an accept whose update is pushed only in a sub frame', () => {
  test('the sub frame update is not read as the main frame state', () => {
    const u = update(1300, { frame: SUB }, { analytics_storage: 'granted', ad_storage: 'granted' });
    expect((u.args[2] as Record<string, string>).ad_storage).toBe('granted');
    expect(u.frame!.main).toBe(false);
    const r = judge({
      dataLayer: [dflt(100, {}, signals('denied')), config(110), u],
      epochs: decision(1000, 'accept', { state: { ...all('denied'), analytics: 'granted', ads: 'granted' } }),
      expected: { accept: ['analytics_storage'] },
    });
    expect(r?.message ?? '').not.toContain('ad_storage');
  });
});

describe('notes for what was not judged', () => {
  const lateEpochs = (nextSource: 'banner' | 'consentMode' = 'consentMode') => [
    epoch({ startT: 0, endT: 1000, label: 'undecided', source: 'start', state: all('denied') }),
    epoch({ startT: 1000, endT: 3500, label: 'granted', state: all('granted') }),
    epoch({ startT: 3500, label: 'granted', source: nextSource, state: all('granted') }),
  ];
  const denied = (t = 3000, vendor: Hit['vendor'] = 'ga4') => hit(t, all('denied'), { gcd: '13p3p3p3p5', vendor });
  const lateNote = 'the consent update came more than 2 s after the banner action, so the update gap was not judged';
  const noDefault = 'no main-frame default was in the dataLayer before the first decision';
  const noGlobal = 'no main-frame global default that sets a stated signal was in the dataLayer before the first decision';
  const found = 'Expected Consent Mode to be set up as the scenario states, and in order, found it so.';

  test('an update after the pair window gives a note and keeps the pass (#1683)', () => {
    const planted = update(3500, {}, { ...signals('granted'), token: 'PLANTED_TOKEN_1683' });
    expect(JSON.stringify(planted)).toContain('PLANTED_TOKEN_1683');
    const r = must(judge({ dataLayer: [dflt(100), config(110), planted], hits: [denied()], epochs: lateEpochs() }));
    expect(r).toEqual({ pass: true, evidence: [], message: lateNote });
    expect(JSON.stringify(r)).not.toContain('PLANTED_TOKEN_1683');
  });

  test.each([
    ['the next epoch is a banner epoch', { epochs: lateEpochs('banner'), hits: [denied()], dataLayer: [dflt(100), config(110), update(3500)] }],
    ['the late update is in a sub frame', { epochs: lateEpochs(), hits: [denied()], dataLayer: [dflt(100), config(110), update(3500, { frame: SUB })] }],
    ['the hit is after the update', { epochs: lateEpochs(), hits: [denied(3600)], dataLayer: [dflt(100), config(110), update(3500)] }],
    ['the hit is not a Google hit', { epochs: lateEpochs(), hits: [denied(3000, 'meta')], dataLayer: [dflt(100), config(110), update(3500)] }],
  ])('no late-update note when %s', (_name, run) => {
    expect(must(judge(run)).message).not.toContain(lateNote);
  });

  test('through evaluate the late update is one warn-severity pass with the note (#1683)', () => {
    const records = [...lateEpochs(), dflt(100), config(110), update(3500), denied()];
    const rs = evaluate(records, parseScenario('start: /')).filter((r) => r.expectation === 'builtin: consentModeOrder');
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ pass: true, severity: 'warn', message: lateNote });
  });

  test('epochs from buildEpochs: a late update that changes the state gives the note, without the no-update note', () => {
    const state = { ...all('granted'), analytics: 'denied' as const };
    const drafts = buildEpochs([{ t: 1000, tEnd: 1000, action: 'accept' }], [{ t: 3500, command: 'update', state, signals: { analytics: 'denied' } }], { startT: 0 });
    const epochs = drafts.map((d) => epoch(d));
    expect(epochs.at(-1)).toMatchObject({ source: 'consentMode', label: 'withdrawn' });
    const dataLayer = [dflt(100), config(110), update(3500, {}, { ...signals('granted'), analytics_storage: 'denied' })];
    const r = must(judge({ dataLayer, hits: [denied()], epochs }));
    expect(r).toEqual({ pass: true, evidence: [], message: lateNote });
    const stated = must(judge({ dataLayer, hits: [denied()], epochs, expected: { default: 'denied' } }));
    expect(stated.message).toContain('so the update gap and the state after the decision were not judged');
    expect(stated.message).not.toContain('was not in the dataLayer');
  });

  test('a late update that repeats the state starts no epoch, so the denied hit still warns', () => {
    const epochs = buildEpochs([{ t: 1000, tEnd: 1000, action: 'accept' }], [{ t: 3500, command: 'update', state: all('granted'), signals: all('granted') }], { startT: 0 }).map((d) => epoch(d));
    expect(epochs.some((e) => e.source === 'consentMode')).toBe(false);
    const late = denied();
    const r = must(judge({ dataLayer: [dflt(100), config(110), update(3500)], hits: [late], epochs }));
    expect(r.message).not.toContain(lateNote);
    expect(r.pass).toBe(false);
    expect(r.evidence).toContain(late.id);
  });

  test('a global default that sets none of the stated signals does not count as compared', () => {
    const r = must(judge({
      dataLayer: [dflt(100, {}, { ad_storage: 'denied', analytics_storage: 'denied' }), config(110)],
      expected: { default: { ad_user_data: 'denied', ad_personalization: 'denied' } },
    }));
    expect(r.pass).toBe(true);
    expect(r.message).toContain(`${noGlobal}, so the stated default was not judged`);
    expect(r.message).not.toContain('found it so');
  });

  test.each([
    ['reject', 'granted'],
    ['accept', 'denied'],
  ] as const)('a %s followed by a late update that sets all %s says the state after the decision was not judged', (action, value) => {
    const epochs = buildEpochs(
      [{ t: 1000, tEnd: 1000, action }],
      [{ t: 100, command: 'default', state: all(value), signals: all(value) }, { t: 3500, command: 'update', state: all(value), signals: all(value) }],
      { startT: 0 },
    ).map((d) => epoch(d));
    expect(epochs[2]).toMatchObject({ source: 'consentMode' });
    const dataLayer = [dflt(100, {}, signals(value)), config(110), update(3500, {}, signals(value))];
    const r = must(judge({ dataLayer, epochs, expected: { default: value } }));
    expect(r.pass).toBe(true);
    expect(r.evidence).toEqual([]);
    expect(r.message).not.toContain('found it so');
    expect(r.message).not.toContain('was not in the dataLayer');
    expect(r.message).toContain('the state after the decision were not judged');
    expect(r.message).toContain('2 s');
    expect(r.message.match(/not judged/g)).toHaveLength(1);
  });

  test('a reject with a deny-all default followed by a late grant-all says the state after the decision was not judged', () => {
    const epochs = buildEpochs(
      [{ t: 1000, tEnd: 1000, action: 'reject' }],
      [{ t: 100, command: 'default', state: all('denied'), signals: all('denied') }, { t: 3500, command: 'update', state: all('granted'), signals: all('granted') }],
      { startT: 0 },
    ).map((d) => epoch(d));
    expect(epochs[2]).toMatchObject({ source: 'consentMode' });
    const dataLayer = [dflt(100), config(110), update(3500)];
    const r = must(judge({ dataLayer, epochs, expected: { default: 'denied' } }));
    expect(r.pass).toBe(true);
    expect(r.evidence).toEqual([]);
    expect(r.message).not.toContain('found it so');
    expect(r.message).toContain('the state after the decision were not judged');
    expect(r.message).toContain('2 s');
  });

  test('a late update that leaves a mixed state says the state after the decision was not judged', () => {
    const state = { ...all('denied'), analytics: 'granted' as const };
    const epochs = buildEpochs(
      [{ t: 1000, tEnd: 1000, action: 'accept' }],
      [{ t: 100, command: 'default', state: all('denied'), signals: all('denied') }, { t: 3500, command: 'update', state, signals: { analytics: 'granted' } }],
      { startT: 0 },
    ).map((d) => epoch(d));
    expect(epochs[2]).toMatchObject({ source: 'consentMode' });
    const dataLayer = [dflt(100), config(110), update(3500, {}, { analytics_storage: 'granted' })];
    const r = must(judge({ dataLayer, epochs, expected: { default: 'denied', accept: ['analytics_storage', 'ad_storage'] } }));
    expect(r.pass).toBe(true);
    expect(r.message).not.toContain('found it so');
    expect(r.message).toContain('the state after the decision were not judged');
    expect(r.message).not.toContain('was not in the dataLayer');
  });

  test('a banner epoch whose own update came before the action ended is not a late update', () => {
    const epochs = [
      epoch({ startT: 0, endT: 1000, label: 'undecided', source: 'start', state: all('denied') }),
      epoch({ startT: 1000, endT: 4990, label: 'granted', state: all('granted') }),
      epoch({ startT: 4990, label: 'granted', source: 'consentMode', decisionT: 4980, state: all('granted') }),
    ];
    const r = must(judge({ dataLayer: [dflt(100), config(110), update(4990)], hits: [denied()], epochs }));
    expect(r.message).not.toContain(lateNote);
  });

  test('both a default and a region not judged read as plural', () => {
    const r = must(judge({ dataLayer: [config(10)], hits: [hit(30, all('denied'))], expected: { default: 'denied', region: ['DK'] } }));
    expect(r.message).toContain('the stated default and region were not judged');
  });

  test.each([
    ['no default was pushed', { dataLayer: [config(10)], expected: { default: 'denied' } as ConsentModeExpectation }, 'default'],
    ['no default was pushed and a region is stated', { dataLayer: [config(10)], expected: { region: ['DK'] } as ConsentModeExpectation }, 'region'],
    ['only a sub frame default was pushed', { dataLayer: [dflt(10, { frame: SUB }), config(20, { frame: SUB })], expected: { default: 'denied' } as ConsentModeExpectation }, 'default'],
    ['only a regional main frame default was pushed', { dataLayer: [dflt(10, {}, { ...signals('denied'), region: ['DK'] }), config(20)], expected: { default: 'denied' } as ConsentModeExpectation }, 'default'],
    ['the main frame default came after the first decision', { dataLayer: [update(1000, {}, signals('denied')), dflt(1500), config(1600)], epochs: decision(1000, 'reject'), expected: { default: 'denied' } as ConsentModeExpectation }, 'default'],
  ])('a stated default or region is not judged when %s (#1684)', (name, run, word) => {
    const planted = push(10, ['config', TID, { user_id: 'PLANTED_TOKEN_1684' }]);
    const r = must(judge({ ...run, hits: [hit(30, all('denied'))] }));
    expect(r.pass).toBe(true);
    expect(r.evidence).toEqual([]);
    expect(r.message).toContain(word === 'default' && name.includes('regional') ? noGlobal : noDefault);
    expect(r.message).toContain('not judged');
    expect(r.message).toContain(word);
    expect(r.message).not.toContain('found it so');
    expect(JSON.stringify(must(judge({ dataLayer: [planted], expected: { default: 'denied' } })))).not.toContain('PLANTED_TOKEN_1684');
  });

  test('a regional main frame default is a judged region, not an unjudged one (#1684)', () => {
    const regional = dflt(10, {}, { ...signals('denied'), region: ['DK'] });
    expect(must(judge({ dataLayer: [regional, config(20)], expected: { region: ['DK'] } })).message).toBe(found);
    const r = must(judge({ dataLayer: [regional, config(20)], expected: { region: ['DK', 'SE'] } }));
    expect(r.pass).toBe(false);
    expect(r.message).not.toContain('was not judged');
    expect(r.message).not.toContain(noDefault);
    // With a default also stated, the same push is a region only: the note names the default and not the region.
    const both = must(judge({ dataLayer: [regional, config(20)], expected: { default: 'denied', region: ['DK'] } }));
    expect(both.message).toContain(`${noGlobal}, so the stated default was not judged`);
    expect(both.message).not.toContain('region');
  });

  test('the reject note stays first when the default is not judged', () => {
    const r = must(judge({ epochs: decision(1000, 'reject'), expected: { default: 'denied' } }));
    expect(r.message).toMatch(/^no update was needed: the default denies all four; /);
    expect(r.message).toContain(noDefault);
  });

  test('no not-judged note when the default was compared, shown by gcd, or not stated', () => {
    expect(must(judge({ dataLayer: [dflt(10), config(20)], expected: { default: 'denied' } })).message).toBe(found);
    expect(must(judge({ dataLayer: [dflt(900), update(1000, {}, signals('denied')), config(1600)], epochs: decision(1000, 'reject'), expected: { default: 'denied' } })).message).toBe(found);
    const gcd = hit(30, all('denied'), { gcd: '11p1p1p1p5' });
    expect(must(judge({ dataLayer: [config(10)], hits: [gcd], expected: { default: 'denied' } })).message).toBe('the default was set outside the dataLayer (template API, TCF or other), so the order was not judged');
    expect(must(judge({ dataLayer: [dflt(10, { frame: SUB }), config(20, { frame: SUB })], hits: [gcd], expected: { default: 'denied' } })).message).toBe(found);
    expect(must(judge({ dataLayer: [config(10)], expected: { accept: ['analytics_storage'] } })).message).toBe(found);
  });

  describe('stated default signals no pushed default set (#1711)', () => {
    const two = { ad_storage: 'denied', analytics_storage: 'denied' };
    const rest = { ad_user_data: 'denied', ad_personalization: 'denied' };
    const note = 'no main-frame global default before the first decision set ad_user_data and ad_personalization, so the stated default for them was not judged';

    test('names the signals no pushed default set, and not found it so', () => {
      const r = must(judge({ dataLayer: [dflt(10, {}, two), config(20)], expected: { default: 'denied' } }));
      expect(r.pass).toBe(true);
      expect(r.evidence).toEqual([]);
      expect(r.message).toBe(note);
      expect(r.message).not.toContain(noGlobal);
    });

    test('keeps the signal order and a mismatch of a compared signal', () => {
      expect(must(judge({ dataLayer: [dflt(10, {}, { analytics_storage: 'denied' }), config(20)], expected: { default: 'denied' } })).message).toContain('ad_storage, ad_user_data and ad_personalization,');
      const r = must(judge({ dataLayer: [dflt(10, {}, { ...two, ad_storage: 'granted' }), config(20)], expected: { default: 'denied' } }));
      expect(r.pass).toBe(false);
      expect(r.message).toContain('ad_storage is granted, expected denied');
      expect(r.message).toContain(`Also: ${note}`);
    });

    test('a value that is not granted or denied counts as not set and is not printed', () => {
      const r = must(judge({ dataLayer: [dflt(10, {}, { ...two, ad_user_data: 'PLANTED_TOKEN_1711', ad_personalization: 'denied' }), config(20)], expected: { default: 'denied' } }));
      expect(r.message).toContain('set ad_user_data, so the stated default for it was not judged');
      expect(JSON.stringify(r)).not.toContain('PLANTED_TOKEN_1711');
    });

    test('no note when the pushes set every stated signal, in a sub frame only, or a gcd shows a default', () => {
      expect(must(judge({ dataLayer: [dflt(10, {}, two), dflt(15, {}, rest), config(20)], expected: { default: 'denied' } })).message).toBe(found);
      const sub = must(judge({ dataLayer: [dflt(10, {}, two), dflt(15, { frame: SUB }, rest), config(20)], expected: { default: 'denied' } }));
      expect(sub.message).toContain(note);
      const gcd = hit(30, all('denied'), { gcd: '11p1p1l1l5' });
      expect(must(judge({ dataLayer: [dflt(10, {}, two), config(20)], hits: [gcd], expected: { default: 'denied' } })).message).toBe(found);
    });
  });
});

describe('notJudgedNote', () => {
  const r = (expectation: string, pass: boolean, message?: string) => ({ expectation, pass, message });
  test('returns the message of a passing builtin result that says not judged', () => {
    expect(notJudgedNote(r('builtin: consentModeOrder', true, 'x was not judged'))).toBe('x was not judged');
    expect(notJudgedNote(r('builtin: consentModeOrder', true, 'no update was needed: the default denies all four'))).toBeUndefined();
    expect(notJudgedNote(r('builtin: consentModeOrder', false, 'x was not judged'))).toBeUndefined();
    expect(notJudgedNote(r('must: {"vendor":"ga4"}', true, 'x was not judged'))).toBeUndefined();
    expect(notJudgedNote(r('rule', true, 'x was not judged'))).toBeUndefined();
  });
});
