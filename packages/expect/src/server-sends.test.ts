import { createIdentity, hashEmail, newId, type ConsentState, type Hit, type HitVia, type Request, type Result, type Step } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { effectiveConsentAt, epochForHit, evaluate, judgeIndex, judgedAt, placeHitsInEpochs, type EvalEpoch } from './evaluate.ts';
import { parseScenario } from './scenario.ts';

const runId = newId('run');
const identity = createIdentity(1);
const unknown = { analytics: 'unknown', ads: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} } as const;
const denied = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied', raw: {} } as const;
const granted = { analytics: 'granted', ads: 'granted', adUserData: 'granted', adPersonalization: 'granted', raw: {} } as const;

const DENIED_UNTIL = 1000;
const epochs: EvalEpoch[] = [
  { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 0, endT: DENIED_UNTIL, source: 'test', label: 'denied', state: denied },
  { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: DENIED_UNTIL, endT: null, source: 'test', label: 'granted', state: granted },
];

interface Pair {
  hit: Hit;
  req: Request;
}

function pair(over: Partial<Hit>, server: boolean): Pair {
  const req: Request = {
    type: 'request', id: newId('request'), runId, stepId: null, t: over.t ?? 0, method: 'POST',
    url: server ? 'https://graph.facebook.com/v21.0/100000000000001/events' : 'https://www.facebook.com/tr/', resourceType: server ? 'fetch' : 'image',
    frameUrl: server ? null : 'http://localhost:3000/', initiator: server ? 'serverContainer' : null, headers: {}, postData: null, outcome: 'stubbed',
    ...(server && { captured: 'serverContainer' as const }),
  };
  const hit: Hit = {
    type: 'hit', id: newId('hit'), runId, stepId: null, requestId: req.id, t: 0, vendor: 'meta', event: 'Purchase',
    consent: unknown, ids: {}, page: null, transport: 'image', params: {}, fields: [], idFields: [], fieldsComplete: true, ...over,
  };
  return { hit, req };
}

const browser = (t: number, over: Partial<Hit> = {}) => pair({ t, ...over }, false);

function capi(t: number, via: HitVia | undefined, over: Partial<Hit> = {}): Pair {
  return pair({ t, vendor: 'meta-capi', transport: 'POST', fields: ['user_data.em[]'], idFields: ['user_data.em[]'], ...(via && { via }), ...over }, true);
}

const link = (to: Pair, confidence: HitVia['confidence']): HitVia => ({ hitId: to.hit.id, by: 'eventId', confidence });

function step(label: string, startedAt: number, endedAt: number): Step {
  return { type: 'step', id: newId('step'), runId, index: 0, kind: 'wait', label, startedAt, endedAt } as unknown as Step;
}

function run(yaml: string, pairs: Pair[], extra: unknown[] = []): Result[] {
  const records = [...pairs.flatMap((p) => [p.hit, p.req]), ...epochs, ...extra];
  return evaluate(records as never, parseScenario(`start: /\n${yaml}`), { identity });
}

const check = (results: Result[], name: string) => results.find((r) => r.expectation === `builtin: ${name}`)!;

describe('judgedAt', () => {
  test('a browser hit keeps its own time, a linked server hit takes its via hit, an unlinked one has none', () => {
    const via = browser(500);
    const linked = capi(1500, link(via, 'exact'));
    const unlinked = capi(1600, undefined);
    const index = judgeIndex([via.hit, linked.hit, unlinked.hit], [via.req, linked.req, unlinked.req]);
    expect(judgedAt(via.hit, index)).toBe(500);
    expect(judgedAt(linked.hit, index)).toBe(500);
    expect(judgedAt(unlinked.hit, index)).toBeUndefined();
  });

  test('a link to a hit that is not in the record counts as unlinked', () => {
    const lost = capi(1500, { hitId: newId('hit'), by: 'eventId', confidence: 'exact' });
    expect(judgedAt(lost.hit, judgeIndex([lost.hit], [lost.req]))).toBeUndefined();
  });

  test('placeHitsInEpochs and effectiveConsentAt use it', () => {
    const via = browser(500);
    const linked = capi(1500, link(via, 'exact'));
    const index = judgeIndex([via.hit, linked.hit], [via.req, linked.req]);
    expect(epochForHit(epochs, linked.hit.t)?.label).toBe('granted');
    expect(placeHitsInEpochs([linked.hit], epochs, 50, index).get(linked.hit)?.label).toBe('denied');
    expect(effectiveConsentAt(linked.hit, epochs, 50, index).adUserData).toBe('denied');
    const unlinked = capi(1500, undefined);
    const none: ConsentState = effectiveConsentAt(unlinked.hit, epochs, 50, judgeIndex([unlinked.hit], [unlinked.req]));
    expect(none.adUserData).toBe('unknown');
  });
});

describe('deniedIdentifiers on a server hit', () => {
  test('an exact link to a hit in the denied epoch fails, though the server hit was sent in the granted one', () => {
    const via = browser(500);
    const sent = capi(1500, link(via, 'exact'));
    expect(epochForHit(epochs, sent.hit.t)?.label).not.toBe(epochForHit(epochs, via.hit.t)?.label);
    const result = check(run('', [via, sent]), 'deniedIdentifiers');
    expect(result.pass).toBe(false);
    expect(result.severity).toBe('fail');
    expect(result.note).toBeUndefined();
    expect(result.evidence).toEqual([sent.hit.id]);
    expect(result.message).toContain('meta-capi');
  });

  test('a probable link fails at warn with the note serverSendProbableLink', () => {
    const via = browser(500);
    const sent = capi(1500, link(via, 'probable'));
    const result = check(run('', [via, sent]), 'deniedIdentifiers');
    expect(result).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink', evidence: [sent.hit.id] });
  });

  test('a probable link next to an exact one still fails', () => {
    const via = browser(500);
    const results = run('', [via, capi(1500, link(via, 'probable')), capi(1600, link(via, 'exact'))]);
    expect(check(results, 'deniedIdentifiers')).toMatchObject({ pass: false, severity: 'fail' });
  });

  test('a probable leak next to an unlinked hit with identifiers warns with serverSendUnlinked', () => {
    const via = browser(500);
    const probable = capi(1200, link(via, 'probable'));
    const unlinked = capi(900, undefined);
    const result = check(run('', [via, probable, unlinked]), 'deniedIdentifiers');
    expect(result).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
    expect(result.evidence).toEqual(expect.arrayContaining([probable.hit.id, unlinked.hit.id]));
    expect(result.message).toContain('Cannot evaluate');
  });

  test('an exact leak next to a probable one and an unlinked hit still fails', () => {
    const via = browser(500);
    const results = run('', [via, capi(1200, link(via, 'probable')), capi(1250, link(via, 'exact')), capi(1300, undefined)]);
    expect(check(results, 'deniedIdentifiers')).toMatchObject({ pass: false, severity: 'fail' });
  });

  test('a link to a hit in the granted epoch passes, though the server hit was sent in the denied one', () => {
    const via = browser(1200);
    const sent = capi(500, link(via, 'exact'));
    expect(epochForHit(epochs, sent.hit.t)?.label).toBe('denied');
    const result = check(run('', [via, sent]), 'deniedIdentifiers');
    expect(result.pass).toBe(true);
    expect(result.note).toBeUndefined();
  });

  test('a hit with no link cannot be judged: cannot evaluate at warn with the note serverSendUnlinked', () => {
    const sent = capi(500, undefined);
    const results = run('', [browser(100), sent]);
    for (const name of ['deniedIdentifiers', 'earlyIdentifiers']) {
      expect(check(results, name)).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked', evidence: [sent.hit.id] });
    }
  });

  describe('an unlinked hit judged by its send time', () => {
    const states = { granted, denied };
    const timeline: EvalEpoch[] = [
      { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 0, endT: 6540, source: 'test', label: 'undecided', state: { ...unknown, analytics: 'unknown' } },
      { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 6540, endT: 7680, source: 'test', label: 'granted', state: states.granted },
      { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 7680, endT: null, source: 'test', label: 'withdrawn', state: states.denied },
    ];
    const runTimeline = (pairs: Pair[]) =>
      evaluate([...pairs.flatMap((p) => [p.hit, p.req]), ...timeline] as never, parseScenario('start: /\n'), { identity });
    const names = ['deniedIdentifiers', 'earlyIdentifiers'];

    test('sent in the granted epoch it passes with no note and the message counts it', () => {
      for (const t of [6720, 6500, 7650]) {
        const results = runTimeline([capi(t, undefined)]);
        for (const name of names) {
          const r = check(results, name);
          expect(r).toMatchObject({ pass: true, evidence: [] });
          expect(r.note).toBeUndefined();
          expect(r.message).toContain('1 unlinked server hit judged by its send time (granted)');
        }
      }
    });

    test('sent after the withdrawal it stays cannot evaluate', () => {
      for (const t of [7900, 7680]) {
        const sent = capi(t, undefined);
        for (const name of names) {
          expect(check(runTimeline([sent]), name)).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked', evidence: [sent.hit.id] });
        }
      }
    });

    test('sent before the grant, outside the grace window, it stays cannot evaluate', () => {
      for (const t of [6000, 6480]) {
        const sent = capi(t, undefined);
        for (const name of names) {
          expect(check(runTimeline([sent]), name)).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked', evidence: [sent.hit.id] });
        }
      }
    });

    test('one hit in the granted epoch and one after the withdrawal: only the second is unjudged', () => {
      const late = capi(7900, undefined);
      const results = runTimeline([capi(6720, undefined), late]);
      for (const name of names) {
        const r = check(results, name);
        expect(r).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked', evidence: [late.hit.id] });
        expect(r.message).toContain('Cannot evaluate: 1 server container hit has no link');
      }
    });

    test('a linked hit is judged by its via hit, not its send time', () => {
      const via = browser(7900);
      const sent = capi(6720, link(via, 'exact'));
      const results = runTimeline([via, sent]);
      expect(check(results, 'deniedIdentifiers')).toMatchObject({ pass: false, severity: 'fail', evidence: [sent.hit.id] });
      expect(check(results, 'deniedIdentifiers').note).toBeUndefined();
      expect(check(results, 'earlyIdentifiers')).toMatchObject({ pass: true, evidence: [] });
      expect(check(results, 'earlyIdentifiers').note).toBeUndefined();
      expect(check(results, 'earlyIdentifiers').message).not.toContain('send time');
    });

    test('a granted label whose state denies a field stays cannot evaluate', () => {
      const mixed = timeline.map((e) => (e.label === 'granted' ? { ...e, state: { ...granted, adUserData: 'denied' as const } } : e));
      const sent = capi(6720, undefined);
      const results = evaluate([sent.hit, sent.req, ...mixed] as never, parseScenario('start: /\n'), { identity });
      for (const name of names) {
        const r = check(results, name);
        expect(r).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked', evidence: [sent.hit.id] });
        expect(r.message).not.toContain('send time');
      }
    });

    test('a Google hit with its own consent is held to it, any other vendor is not', () => {
      const own = { ...granted, ads: 'denied' } as const;
      const google = capi(6720, undefined, { vendor: 'ga4', consent: own });
      for (const name of names) expect(check(runTimeline([google]), name)).toMatchObject({ pass: false, note: 'serverSendUnlinked' });
      const meta = capi(6720, undefined, { consent: own });
      for (const name of names) expect(check(runTimeline([meta]), name)).toMatchObject({ pass: true });
      const clean = capi(6720, undefined, { vendor: 'ga4', consent: granted });
      for (const name of names) expect(check(runTimeline([clean]), name)).toMatchObject({ pass: true });
    });
  });

  test('an unreadable browser hit keeps its result and severity next to an unlinked server hit', () => {
    const cut = browser(500, { vendor: 'meta', fieldsComplete: false, fields: ['ev'], idFields: [] });
    const unlinked = capi(600, undefined);
    const result = check(run('', [cut, unlinked]), 'deniedIdentifiers');
    expect(result).toMatchObject({ pass: false, severity: 'fail', note: 'cannotEvaluateBody' });
    expect(result.evidence).toEqual(expect.arrayContaining([cut.hit.id, unlinked.hit.id]));
  });

  test('an unreadable browser hit keeps its severity next to a probable server hit that leaks', () => {
    const via = browser(500);
    const sent = capi(1500, link(via, 'probable'));
    const cut = browser(600, { vendor: 'meta', fieldsComplete: false, fields: ['ev'], idFields: [] });
    const result = check(run('', [via, sent, cut]), 'deniedIdentifiers');
    expect(result).toMatchObject({ pass: false, severity: 'fail' });
    expect(result.note).toBeUndefined();
    expect(check(run('', [via, sent]), 'deniedIdentifiers')).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink' });
  });

  test('a pass that rests on a probable link carries the note', () => {
    const via = browser(1200);
    const sent = capi(500, link(via, 'probable'));
    const results = run('', [via, sent]);
    expect(check(results, 'deniedIdentifiers')).toMatchObject({ pass: true, note: 'serverSendProbableLink' });
    const exact = run('', [via, capi(500, link(via, 'exact'))]);
    expect(check(exact, 'deniedIdentifiers').note).toBeUndefined();
  });

  test('an unlinked hit with no identifiers leaves the checks alone', () => {
    const quiet = capi(500, undefined, { fields: ['event_name'], idFields: [] });
    const results = run('', [quiet]);
    expect(check(results, 'deniedIdentifiers').pass).toBe(true);
    expect(check(results, 'earlyIdentifiers').pass).toBe(true);
  });
});

describe('rules on a server hit', () => {
  const rule = (yaml: string, pairs: Pair[], extra: unknown[] = []) => run(`expect:\n${yaml}`, pairs, extra)[0]!;

  test('in: epoch(denied) uses the via hit time, not the server hit time', () => {
    const via = browser(500);
    const sent = capi(1500, link(via, 'exact'));
    const text = '  mustNot:\n    - { vendor: meta-capi, in: epoch(denied) }';
    expect(rule(text, [via, sent])).toMatchObject({ pass: false, evidence: [sent.hit.id] });
    expect(rule('  must:\n    - { vendor: meta-capi, in: epoch(granted) }', [via, sent]).pass).toBe(false);
  });

  test('after: uses the via hit time', () => {
    const via = browser(500);
    const sent = capi(1500, link(via, 'exact'));
    const go = step('go', 0, 800);
    expect(sent.hit.t).toBeGreaterThanOrEqual(go.endedAt!);
    const text = 'steps:\n  - { wait: 1s, label: go }\nexpect:\n  mustNot:\n    - { vendor: meta-capi, after: go }';
    expect(run(text, [via, sent], [go])[0]!.pass).toBe(true);
  });

  test('a failing mustNot on a probable link warns, a passing must on one carries the note', () => {
    const via = browser(500);
    const sent = capi(1500, link(via, 'probable'));
    expect(rule('  mustNot:\n    - { vendor: meta-capi, in: epoch(denied) }', [via, sent])).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink' });
    expect(rule('  must:\n    - { vendor: meta-capi, in: epoch(denied) }', [via, sent])).toMatchObject({ pass: true, note: 'serverSendProbableLink' });
  });

  test('a probable link does not soften a verdict that does not depend on time', () => {
    const via = browser(500);
    const sent = capi(1500, link(via, 'probable'), { page: 'https://shop.example/web-pixels@abc/sandbox/modern/' });
    const flag = { type: 'flag', id: newId('flag'), runId, kind: 'possibleRealData', recordIds: [sent.req.id, sent.hit.id], detail: 'a foreign email' };
    const results = run('expect:\n  mustNot:\n    - { vendor: meta-capi }', [via, sent], [flag]);
    expect(results[0]).toMatchObject({ pass: false });
    expect(results[0]!.severity).toBeUndefined();
    expect(results[0]!.note).toBeUndefined();
    expect(check(results, 'possibleRealData')).toMatchObject({ pass: false, severity: 'fail' });
    expect(check(results, 'possibleRealData').note).toBeUndefined();
    expect(check(results, 'sandboxPageUrl')).toMatchObject({ pass: false, severity: 'fail' });
    expect(check(results, 'sandboxPageUrl').note).toBeUndefined();
  });

  test('a consent-scoped rule that meets an unlinked hit cannot be judged', () => {
    const sent = capi(1500, undefined);
    expect(rule('  mustNot:\n    - { vendor: meta-capi, in: epoch(denied) }', [sent])).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked', evidence: [sent.hit.id] });
    expect(rule('  must:\n    - { vendor: meta-capi, consent.adUserData: granted }', [sent])).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
  });

  test('a scoped mustNot that passes on a probable link carries the note', () => {
    const via = browser(1200);
    const sent = capi(500, link(via, 'probable'));
    expect(rule('  mustNot:\n    - { vendor: meta-capi, in: epoch(denied) }', [via, sent])).toMatchObject({ pass: true, note: 'serverSendProbableLink' });
  });

  test('a failing must stays as it is when an unlinked hit could not change it', () => {
    const unlinked = capi(1500, undefined);
    const wrong = browser(1200, { vendor: 'meta-capi', params: { em: 'a'.repeat(64) }, fields: ['em'], idFields: ['em'] });
    const hashes = rule('  must:\n    - { vendor: meta-capi, in: epoch(granted), identity.hashesMatch: true }', [wrong, unlinked]);
    expect(hashes.pass).toBe(false);
    expect(hashes.note).toBeUndefined();
    expect(hashes.severity).toBeUndefined();
    const overflow = rule('  must:\n    - { vendor: meta-capi, in: epoch(granted), count: 0 }', [browser(1100, { vendor: 'meta-capi' }), unlinked]);
    expect(overflow.pass).toBe(false);
    expect(overflow.note).toBeUndefined();
    expect(overflow.severity).toBeUndefined();
  });

  test('a scoped hashesMatch must on a probable link with a wrong hash still fails', () => {
    const via = browser(1200);
    const sent = capi(1300, link(via, 'probable'), { params: { 'user_data.em[]': 'a'.repeat(64) } });
    const result = rule('  must:\n    - { vendor: meta-capi, in: epoch(granted), identity.hashesMatch: true }', [via, sent]);
    expect(result.pass).toBe(false);
    expect(result.severity).toBeUndefined();
    expect(result.note).toBeUndefined();
  });

  test('a failing scoped must does not fail on an unlinked hit that is sent after the epoch', () => {
    const sent = capi(1500, undefined);
    expect(rule('  must:\n    - { vendor: meta-capi, in: epoch(denied) }', [sent])).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
  });

  test('a passing scoped must with an upper count bound cannot be judged against an unlinked hit', () => {
    const via = browser(1100, { vendor: 'meta-capi' });
    const sent = capi(500, undefined);
    expect(rule('  must:\n    - { vendor: meta-capi, in: epoch(granted), count: \'<= 1\' }', [via, sent])).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
  });

  test('an exact count that one of two unlinked hits would meet cannot be judged', () => {
    const results = rule('  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 1 }', [capi(500, undefined), capi(600, undefined)]);
    expect(results).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
  });

  describe('an exact count tries every placement of the unlinked hits', () => {
    const wrongEm = { fields: ['em'], params: { em: 'a'.repeat(64) } };
    const rightEm = { fields: ['em'], params: { em: hashEmail(identity.email).hex } };
    const only = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 1, body.only: [event_name] }';
    const hashes = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 1, identity.hashesMatch: true }';
    const plain = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 1 }';
    const dirty = { fields: ['event_name', 'email'], idFields: [] };
    const clean = { fields: ['event_name'], idFields: [] };

    // Invariant: a hard verdict needs every placement of the unlinked hits to give it. Each row has an A and a B, both unlinked.
    const table: { shape: string; yaml: string; a: Partial<Hit>; b: Partial<Hit>; warns: boolean }[] = [
      { shape: 'plain count, two hits', yaml: plain, a: {}, b: {}, warns: true },
      { shape: 'body.only, A outside and B clean', yaml: only, a: dirty, b: clean, warns: true },
      { shape: 'body.only, A clean and B outside', yaml: only, a: clean, b: dirty, warns: true },
      { shape: 'body.only, both outside', yaml: only, a: dirty, b: dirty, warns: false },
      { shape: 'hashesMatch, A wrong and B right', yaml: hashes, a: wrongEm, b: rightEm, warns: true },
      { shape: 'hashesMatch, both wrong', yaml: hashes, a: wrongEm, b: wrongEm, warns: false },
    ];
    test.each(table)('$shape', ({ yaml, a, b, warns }) => {
      const result = rule(yaml, [capi(500, undefined, a), capi(600, undefined, b)]);
      expect(result.pass).toBe(false);
      if (warns) expect(result).toMatchObject({ severity: 'warn', note: 'serverSendUnlinked' });
      else expect(result.note).toBeUndefined();
    });

    test('with more than 10 unlinked hits in scope it warns without a search', () => {
      const many = (n: number) => Array.from({ length: n }, (_, i) => capi(100 + i, undefined, { ...dirty }));
      expect(rule(only, many(10)).note).toBeUndefined();
      expect(rule(only, many(11))).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
    });

    test('a plain exact count that no number of placed hits can meet stays a hard FAIL with more than 10 unlinked hits', () => {
      const five = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 5 }';
      const direct = Array.from({ length: 6 }, (_, i) => browser(100 + i, { vendor: 'meta-capi' }));
      const unlinked = Array.from({ length: 11 }, (_, i) => capi(500 + i, undefined));
      expect(rule(five, direct)).toMatchObject({ pass: false });
      const result = rule(five, [...direct, ...unlinked]);
      expect(result.pass).toBe(false);
      expect(result.note).toBeUndefined();
      expect(result.severity).toBeUndefined();
    });

    test('a plain exact count with many unlinked and probable hits is decided by number, quickly', () => {
      const five = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 5 }';
      const direct = Array.from({ length: 6 }, (_, i) => browser(100 + i, { vendor: 'meta-capi' }));
      const unlinked = Array.from({ length: 50 }, (_, i) => capi(300 + i, undefined));
      const vias = Array.from({ length: 10 }, (_, i) => browser(500 + i));
      const probable = vias.map((via, i) => capi(1500 + i, link(via, 'probable')));
      const unrelated = Array.from({ length: 200 }, (_, i) => browser(3000 + i));
      const started = performance.now();
      const result = rule(five, [...direct, ...unlinked, ...vias, ...probable, ...unrelated]);
      expect(result.pass).toBe(false);
      expect(result.note).toBeUndefined();
      expect(performance.now() - started).toBeLessThan(3000);
    });

    test('a plain exact count that no number of probable hits can meet stays a hard FAIL with more than 10 probable hits', () => {
      const vias = Array.from({ length: 11 }, (_, i) => browser(500 + i));
      const probable = vias.map((via, i) => capi(1500 + i, link(via, 'probable')));
      const cases: [string, number][] = [['0', 1], ['2', 4]];
      for (const [count, exact] of cases) {
        const yaml = `  must:\n    - { vendor: meta-capi, in: epoch(denied), count: ${count} }`;
        const direct = Array.from({ length: exact }, (_, i) => browser(100 + i, { vendor: 'meta-capi' }));
        expect(rule(yaml, direct).pass).toBe(false);
        const result = rule(yaml, [...direct, ...vias, ...probable]);
        expect(result.pass, `count ${count}`).toBe(false);
        expect(result.note, `count ${count}`).toBeUndefined();
        expect(result.severity, `count ${count}`).toBeUndefined();
      }
    });
  });

  describe('an exact count tries every placement of the probable links', () => {
    const exact = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 1 }';

    test('a failing count that one hit placed by its own time would meet warns', () => {
      const viaX = browser(500);
      const viaY = browser(600);
      const results = rule(exact, [viaX, viaY, capi(1500, link(viaX, 'probable')), capi(1600, link(viaY, 'probable'))]);
      expect(results).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink' });
    });

    test('a passing count that one hit placed by its own time would break carries the note', () => {
      const viaX = browser(500);
      const viaY = browser(1200);
      const direct = browser(100, { vendor: 'meta-capi' });
      const two = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 2 }';
      const results = rule(two, [direct, viaX, viaY, capi(1500, link(viaX, 'probable')), capi(600, link(viaY, 'probable'))]);
      expect(results).toMatchObject({ pass: true, note: 'serverSendProbableLink' });
    });

    describe('a body.has name found only nested does not hide a probable placement', () => {
      const has = (count: number) => `  must:\n    - { vendor: meta-capi, in: epoch(denied), count: ${count}, body.has: [email] }`;
      const nested = { fields: ['user_data.email'], idFields: [] };
      const top = { fields: ['email'], idFields: [] };
      const runs = () => {
        const viaX = browser(1200);
        return [browser(100, { vendor: 'meta-capi', ...nested }), viaX, capi(600, link(viaX, 'probable'), top)];
      };

      test('a failing count that own-time placement would meet warns', () => {
        expect(rule(has(1), runs())).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink' });
      });

      test('a passing count that own-time placement would break carries the note', () => {
        expect(rule(has(0), runs())).toMatchObject({ pass: true, note: 'serverSendProbableLink' });
      });
    });

    test('a count that every placement gives the same verdict for has no note', () => {
      const viaX = browser(500);
      const viaY = browser(600);
      const three = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 3 }';
      const results = rule(three, [viaX, viaY, capi(100, link(viaX, 'probable')), capi(200, link(viaY, 'probable'))]);
      expect(results.pass).toBe(false);
      expect(results.note).toBeUndefined();
    });

    test('a count that leaving out one of two probable hits would meet warns', () => {
      const viaX = browser(500);
      const viaY = browser(600);
      const results = rule(exact, [viaX, viaY, capi(100, link(viaX, 'probable')), capi(200, link(viaY, 'probable'))]);
      expect(results).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink' });
    });

    test('a failing count with a direct browser hit next to a probable hit warns when moving it would meet the count', () => {
      const direct = browser(100, { vendor: 'meta-capi' });
      const viaX = browser(500);
      const results = rule(exact, [direct, viaX, capi(1500, link(viaX, 'probable'))]);
      expect(results).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink' });
    });

    test('probable hits outside the rule scope do not make a failing count warn', () => {
      const vias = Array.from({ length: 7 }, (_, i) => browser(500 + i));
      const other = vias.map((v, i) => capi(1500 + i, link(v, 'probable'), { vendor: 'ga4' }));
      const results = rule(exact, [...vias, ...other]);
      expect(results.pass).toBe(false);
      expect(results.note).toBeUndefined();
    });

    test('a count that only an unlinked and a probable hit placed together would meet warns', () => {
      const via = browser(1200, { vendor: 'ga4' });
      const two = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 2 }';
      const results = rule(two, [via, capi(500, link(via, 'probable')), capi(600, undefined)]);
      expect(results).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
    });

    describe('a hit placed by its own time alone changes the verdict', () => {
      const onlyOne = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 1, body.only: [event_name] }';
      const hashOne = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 1, identity.hashesMatch: true }';
      const cleanBody = { fields: ['event_name'], idFields: [] };
      const rightEm = { fields: ['em'], params: { em: hashEmail(identity.email).hex } };
      const table: { shape: string; yaml: string; own: Partial<Hit>; warns: boolean }[] = [
        { shape: 'plain count', yaml: exact, own: {}, warns: true },
        { shape: 'body.only, a clean hit', yaml: onlyOne, own: cleanBody, warns: true },
        { shape: 'identity.hashesMatch, a right hash', yaml: hashOne, own: rightEm, warns: true },
        { shape: 'body.only, a dirty hit', yaml: onlyOne, own: { fields: ['event_name', 'email'], idFields: [] }, warns: false },
      ];
      test.each(table)('a hit linked into granted and sent in denied: $shape', ({ yaml, own, warns }) => {
        const later = browser(1200);
        const sent = capi(600, link(later, 'probable'), own);
        expect(judgedAt(sent.hit, judgeIndex([later.hit, sent.hit], [later.req, sent.req]))).toBe(1200);
        const result = rule(yaml, [later, sent]);
        expect(result.pass).toBe(false);
        if (warns) expect(result).toMatchObject({ severity: 'warn', note: 'serverSendProbableLink' });
        else expect(result.note).toBeUndefined();
      });

      test('a passing count that the hit placed by its own time would break carries the note', () => {
        const later = browser(1200);
        const direct = browser(100, { vendor: 'meta-capi' });
        const results = rule(exact, [direct, later, capi(600, link(later, 'probable'))]);
        expect(results).toMatchObject({ pass: true, note: 'serverSendProbableLink' });
      });
    });

    describe('every placement is tried up to 10 hits', () => {
      const only = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 1, body.only: [event_name] }';
      const dirty = { fields: ['event_name', 'email'], idFields: [] };
      const probables = (n: number) => {
        const vias = Array.from({ length: n }, (_, i) => browser(500 + i));
        return [...vias, ...vias.map((v, i) => capi(1500 + i, link(v, 'probable'), dirty))];
      };

      test('10 dirty probable hits fail, 11 warn', () => {
        const ten = rule(only, probables(10));
        expect(ten.pass).toBe(false);
        expect(ten.severity).not.toBe('warn');
        expect(ten.note).toBeUndefined();
        expect(rule(only, probables(11))).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink' });
      });

      test('4 dirty unlinked and 4 dirty probable hits fail', () => {
        const unlinked = Array.from({ length: 4 }, (_, i) => capi(100 + i, undefined, dirty));
        const result = rule(only, [...probables(4), ...unlinked]);
        expect(result.pass).toBe(false);
        expect(result.severity).not.toBe('warn');
        expect(result.note).toBeUndefined();
      });

      test('an exact browser leak next to 7 probable hits still fails a count of 0', () => {
        const zero = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: 0 }';
        const result = rule(zero, [browser(100, { vendor: 'meta-capi' }), ...probables(7)]);
        expect(result.pass).toBe(false);
        expect(result.severity).not.toBe('warn');
        expect(result.note).toBeUndefined();
      });
    });

    describe('an at-least count places each probable hit by its link or its own time', () => {
      const atLeastTwo = '  must:\n    - { vendor: meta-capi, in: epoch(denied), count: ">= 2" }';

      test('one hit by its link and one by its own time meet it', () => {
        const viaX = browser(500);
        const viaY = browser(1200);
        const results = rule(atLeastTwo, [viaX, viaY, capi(1500, link(viaX, 'probable')), capi(600, link(viaY, 'probable'))]);
        expect(results).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendProbableLink' });
      });

      test('an unlinked and a probable hit placed together meet it', () => {
        const via = browser(1200);
        const results = rule(atLeastTwo, [via, capi(600, link(via, 'probable')), capi(700, undefined)]);
        expect(results).toMatchObject({ pass: false, severity: 'warn', note: 'serverSendUnlinked' });
      });

      test('two hits that no placement can bring into scope fail', () => {
        const viaX = browser(1200);
        const viaY = browser(1300);
        const result = rule(atLeastTwo, [viaX, viaY, capi(1500, link(viaX, 'probable')), capi(1600, link(viaY, 'probable'))]);
        expect(result.pass).toBe(false);
        expect(result.note).toBeUndefined();
      });
    });
  });

  test('a rule without a consent scope counts an unlinked hit as it does any other', () => {
    const sent = capi(1500, undefined);
    expect(rule('  must:\n    - { vendor: meta-capi }', [sent])).toMatchObject({ pass: true });
    const found = rule('  mustNot:\n    - { vendor: meta-capi }', [sent]);
    expect(found.pass).toBe(false);
    expect(found.severity).toBeUndefined();
  });

  test('before: consent never takes an unlinked hit as early', () => {
    const sent = capi(1500, undefined);
    const results = run('expect:\n  mustNot:\n    - { vendor: meta-capi, before: consent }', [sent]);
    expect(results[0]).toMatchObject({ note: 'serverSendUnlinked' });
  });
});

describe('a container that rejected the browser requests', () => {
  const NOTE = 'serverContainerRejected';
  const MESSAGE = 'cannot evaluate: the server container rejected most browser requests';
  const container = { image: 'ok', requests: 5 };

  function toContainer(n: number): Request[] {
    return Array.from({ length: n }, (_, i) => ({
      type: 'request', id: newId('request'), runId, stepId: null, t: i, method: 'POST', url: 'http://127.0.0.1:3100/g/collect?v=2', resourceType: 'fetch',
      frameUrl: 'http://localhost:3000/', initiator: null, headers: {}, postData: null, outcome: 'stubbed',
    })) as Request[];
  }
  const answers = (requests: Request[], statuses: number[]) =>
    requests.map((r, i) => ({ type: 'response', id: newId('response'), requestId: r.id, status: statuses[i]!, setCookieNames: [] }));

  type Rec = { type: string; id: string; requestId?: string; vendor?: string; captured?: string; status?: number; serverContainer?: { error?: string } };
  type Opts = { statuses?: number[]; serverContainer?: unknown; pairs?: Pair[]; builtins?: string };
  function records(opts: Opts = {}): Rec[] {
    const requests = toContainer(5);
    const runRecord = { type: 'run', id: runId, identity, ...(opts.serverContainer !== null && { serverContainer: opts.serverContainer ?? container }) };
    return [runRecord, ...requests, ...answers(requests, opts.statuses ?? [400, 400, 400, 400, 400]), ...(opts.pairs ?? []).flatMap((p) => [p.hit, p.req]), ...epochs];
  }
  function go(yaml: string, opts: Opts = {}): Result[] {
    return evaluate(records(opts) as never, parseScenario(`start: /\n${yaml}\noptions: { serverHosts: [127.0.0.1]${opts.builtins ?? ''} }`), { identity });
  }
  const serverHits = (opts: Opts) => {
    const rs = records(opts);
    const hits = rs.filter((r) => r.type === 'hit' && r.vendor === 'meta-capi');
    return hits.filter((h) => rs.some((r) => r.id === h.requestId && r.captured === 'serverContainer'));
  };
  const rules = 'expect:\n  must:\n    - { vendor: meta-capi, sentBy: server }\n  mustNot:\n    - { vendor: meta-capi }';
  const mustOf = (rs: Result[]) => rs.find((r) => r.expectation.startsWith('must: '))!;
  const mustNotOf = (rs: Result[]) => rs.find((r) => r.expectation.startsWith('mustNot: '))!;
  const expectOld = (rs: Result[]) => {
    expect(mustOf(rs)).toMatchObject({ pass: false });
    expect(mustOf(rs).note).toBeUndefined();
    expect(mustOf(rs).severity).toBeUndefined();
    expect(mustNotOf(rs)).toMatchObject({ pass: true });
    expect(mustNotOf(rs).note).toBeUndefined();
  };

  test('the input rejects, and an absence verdict reads cannot evaluate', () => {
    const rs = go(rules);
    expect(check(rs, 'serverContainerRejected').pass).toBe(false);
    for (const r of [mustOf(rs), mustNotOf(rs)]) expect(r).toMatchObject({ pass: false, severity: 'warn', note: NOTE, message: MESSAGE });
  });

  test('a builtins override does not change it', () => {
    const rs = go(rules, { builtins: ', builtins: { serverContainerRejected: fail }' });
    expect(check(rs, 'serverContainerRejected')).toMatchObject({ pass: false, severity: 'fail' });
    for (const r of [mustOf(rs), mustNotOf(rs)]) expect(r).toMatchObject({ pass: false, severity: 'warn', note: NOTE });
  });

  test('the container has an error: the old verdicts stay', () => {
    const opts = { serverContainer: { ...container, error: 'exited' } };
    expect(records(opts).find((r) => r.type === 'run')?.serverContainer?.error).toBe('exited');
    const rs = go(rules, opts);
    expect(rs.find((r) => r.expectation === 'builtin: serverContainerRejected')).toBeUndefined();
    expectOld(rs);
  });

  test('there is no container: the old verdicts stay', () => {
    const opts = { serverContainer: null };
    expect(records(opts).find((r) => r.type === 'run')?.serverContainer).toBeUndefined();
    const rs = go(rules, opts);
    expect(rs.find((r) => r.expectation === 'builtin: serverContainerRejected')).toBeUndefined();
    expectOld(rs);
  });

  test('only 1 of 5 requests is rejected: the rejected check passes and no rule carries its note', () => {
    const opts = { statuses: [400, 200, 200, 200, 200] };
    expect(records(opts).filter((r) => r.type === 'response' && r.status === 400)).toHaveLength(1);
    const rs = go(rules, opts);
    expect(check(rs, 'serverContainerRejected').pass).toBe(true);
    expect(mustOf(rs)).toMatchObject({ pass: false });
    expect(mustOf(rs).note).toBeUndefined();
    expect(mustOf(rs).severity).toBeUndefined();
    expect(rs.filter((r) => r.note === NOTE)).toEqual([]);
    // The four answered requests sent no vendor call, so the container is silent and the passed mustNot cannot be evaluated.
    expect(mustNotOf(rs)).toMatchObject({ pass: false, severity: 'warn', note: 'serverContainerSilent' });
  });

  test('a matching server hit keeps a passing must', () => {
    const opts = { pairs: [capi(1500, undefined)] };
    expect(serverHits(opts)).toHaveLength(1);
    const rs = go(rules, opts);
    expect(check(rs, 'serverContainerRejected').pass).toBe(false);
    expect(mustOf(rs)).toMatchObject({ pass: true });
    expect(mustOf(rs).note).toBeUndefined();
  });

  test('a matching server hit keeps a failing mustNot', () => {
    const opts = { pairs: [capi(1500, undefined)] };
    expect(serverHits(opts)).toHaveLength(1);
    const rs = go(rules, opts);
    expect(check(rs, 'serverContainerRejected').pass).toBe(false);
    expect(mustNotOf(rs)).toMatchObject({ pass: false });
    expect(mustNotOf(rs).severity).toBeUndefined();
    expect(mustNotOf(rs).note).toBeUndefined();
  });

  test.each([
    ['too many hits for an exact count', 'count: 1', [capi(1500, undefined), capi(1600, undefined)]],
    ['a failed identity.hashesMatch', 'identity.hashesMatch: true', [capi(1500, undefined, { params: { 'user_data.em[]': 'deadbeef' } })]],
  ])('a must that fails with its hits present keeps FAIL: %s', (_name, extra, pairs) => {
    expect(serverHits({ pairs }).length).toBe(pairs.length);
    const rs = go(`expect:\n  must:\n    - { vendor: meta-capi, sentBy: server, ${extra} }`, { pairs });
    expect(check(rs, 'serverContainerRejected').pass).toBe(false);
    expect(mustOf(rs).pass).toBe(false);
    expect(mustOf(rs).note).toBeUndefined();
    expect(mustOf(rs).severity).toBeUndefined();
  });

  const nestedRules = "expect:\n  must:\n    - { vendor: meta-capi, sentBy: server, body: { has: ['em[]'] } }\n  mustNot:\n    - { vendor: meta-capi, body: { has: ['em[]'] } }";

  test('a nestedNameOnly hint reads cannot evaluate', () => {
    const rs = go(nestedRules, { pairs: [capi(1500, undefined)] });
    expect(check(rs, 'serverContainerRejected').pass).toBe(false);
    for (const r of [mustOf(rs), mustNotOf(rs)]) expect(r).toMatchObject({ pass: false, severity: 'warn', note: NOTE, message: MESSAGE });
  });

  test('a body.has ph[] must with sentBy server reads cannot evaluate', () => {
    const rs = go("expect:\n  must:\n    - { vendor: meta-capi, sentBy: server, body: { has: ['ph[]'] } }", { pairs: [capi(1500, undefined)] });
    expect(check(rs, 'serverContainerRejected').pass).toBe(false);
    expect(mustOf(rs)).toMatchObject({ pass: false, severity: 'warn', note: NOTE, message: MESSAGE });
  });

  test('a body rule that reads cannotEvaluateBody keeps its note and verdict', () => {
    const sent = capi(1500, undefined, { fieldsComplete: false });
    expect(sent.hit.fieldsComplete).toBe(false);
    const rs = go("expect:\n  must:\n    - { vendor: meta-capi, sentBy: server, body: { has: ['ph[]'] } }", { pairs: [sent] });
    expect(check(rs, 'serverContainerRejected').pass).toBe(false);
    expect(mustOf(rs)).toMatchObject({ pass: false, note: 'cannotEvaluateBody' });
    expect(mustOf(rs).severity).toBeUndefined();
    expect(mustOf(rs).message).toMatch(/^cannot evaluate: body not fully recorded/);
  });

  test('a nestedNameOnly hint keeps its verdict when little was rejected', () => {
    const opts = { pairs: [capi(1500, undefined)], statuses: [400, 200, 200, 200, 200] };
    const rs = go(nestedRules, opts);
    expect(check(rs, 'serverContainerRejected').pass).toBe(true);
    expect(mustOf(rs)).toMatchObject({ pass: false, note: 'nestedNameOnly' });
    expect(mustOf(rs).severity).not.toBe('warn');
  });

  test('a sentBy browser rule keeps its verdict', () => {
    const rs = go('expect:\n  must:\n    - { vendor: meta-capi, sentBy: browser }\n  mustNot:\n    - { vendor: meta-capi, sentBy: browser }');
    expect(check(rs, 'serverContainerRejected').pass).toBe(false);
    expect(mustOf(rs)).toMatchObject({ pass: false });
    expect(mustOf(rs).note).toBeUndefined();
    expect(mustNotOf(rs)).toMatchObject({ pass: true });
    expect(mustNotOf(rs).note).toBeUndefined();
  });
});
