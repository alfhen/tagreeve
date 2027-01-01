import { newId, type Request, type Response } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { tagScriptFailed } from './tag-script-failed.ts';
import { evaluate } from './evaluate.ts';
import { parseScenario, BUILTIN_NAMES } from './scenario.ts';

const runId = newId('run');
const SGTM = 'sgtm.shop.example';

function req(url: string, over: Partial<Request> = {}): Request {
  return { type: 'request', id: newId('request'), runId, stepId: null, t: 1, method: 'GET', url, resourceType: 'script', frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'failed', ...over } as Request;
}
const res = (r: Request, status: number): Response => ({ type: 'response', id: newId('response'), requestId: r.id, status, setCookieNames: [] });
const judge = (requests: Request[], statuses: number[], serverHosts: string[] = [SGTM]) =>
  tagScriptFailed(requests, requests.flatMap((r, i) => (statuses[i] === undefined || statuses[i] === 0 ? [] : [res(r, statuses[i]!)])), serverHosts);

describe('what is counted', () => {
  test('two 404 loads of one script from a serverHosts host group into one clause with the count', () => {
    const a = req(`https://${SGTM}/gtag/js?id=G-PWTEST0001`);
    const b = req(`https://${SGTM}/gtag/js?id=G-PWTEST0001`);
    const ok = req(`https://${SGTM}/other.js`, { outcome: 'stubbed' });
    const r = judge([a, b, ok], [404, 404, 200])!;
    expect(r.pass).toBe(false);
    expect(r.message).toBe(`2 tag script loads answered an error: ${SGTM}/gtag/js 404 x2.`);
    expect(r.evidence).toEqual([a.id, b.id]);
  });

  test('a single error is enough: another script answering 200 does not clear it', () => {
    const r = judge([req('https://www.googletagmanager.com/gtm.js?id=GTM-PWTEST1'), req('https://connect.facebook.net/en_US/fbevents.js')], [500, 200])!;
    expect(r.message).toBe('1 tag script load answered an error: www.googletagmanager.com/gtm.js 500 x1.');
  });

  test('different statuses of one path and different hosts stay separate clauses', () => {
    const r = judge([req(`https://${SGTM}/a.js`), req(`https://${SGTM}/a.js`), req('https://s.pinimg.com/ct/core.js')], [404, 503, 403])!;
    expect(r.message).toBe(`3 tag script loads answered an error: ${SGTM}/a.js 404 x1, ${SGTM}/a.js 503 x1, s.pinimg.com/ct/core.js 403 x1.`);
  });

  test('a pass says how many loads answered', () => {
    const r = judge([req(`https://${SGTM}/a.js`), req('https://connect.facebook.net/en_US/fbevents.js')], [200, 304])!;
    expect(r).toEqual({ pass: true, evidence: [], message: 'All 2 tag script loads answered: sgtm.shop.example x1, connect.facebook.net x1.' });
  });

  test.each([
    ['no response', (): [Request, number] => [req(`https://${SGTM}/a.js`), 0]],
    ['another resource type, such as a prefetch', (): [Request, number] => [req(`https://${SGTM}/a.js`, { resourceType: 'other' }), 404]],
    ['a server container call', (): [Request, number] => [req(`https://${SGTM}/a.js`, { captured: 'serverContainer' }), 404]],
    ['a request found only in the net log', (): [Request, number] => [req(`https://${SGTM}/a.js`, { captured: 'netlog' }), 404]],
    ['a script on the site\'s own host', (): [Request, number] => [req('https://www.shop.example/assets/app.js'), 404]],
    ['a host that is only in a tracker list file', (): [Request, number] => [req('https://alb.example.net/lib.js'), 404]],
  ])('%s is not counted and, alone, gives no result', (_name, make) => {
    const [r, status] = make();
    expect(judge([r], [status])).toBeUndefined();
  });

  test('an excluded error does not turn a clean run into a warning', () => {
    const own = req('https://www.shop.example/assets/app.js');
    const ok = req(`https://${SGTM}/a.js`);
    expect(judge([own, ok], [404, 200])).toMatchObject({ pass: true, message: `All 1 tag script load answered: ${SGTM} x1.` });
  });
});

describe('what the message holds', () => {
  const SEGMENT_HEX = 'a3f9c2d41b7e4c58a3f9c2d41b7e4c58';
  const cases: [string, string, string][] = [
    ['a hex file name with a plain extension', `/loader/${SEGMENT_HEX}.js`, '/loader/(other).js'],
    ['a hex part inside a multi-dot name', `/loader/app.${SEGMENT_HEX}.js`, '/loader/(other).js'],
    ['a hex first part before a readable part', `/loader/${SEGMENT_HEX}.bundle.js`, '/loader/(other).js'],
    ['a hex part before a phone split on dots', `/loader/${SEGMENT_HEX}.415.555.0123.js`, '/loader/(other).js'],
    ['a hex stem before a suffix that is not plain', `/loader/${SEGMENT_HEX}.min2024`, '/loader/(other)'],
    ['a hex suffix', `/loader/lib.${SEGMENT_HEX}`, '/loader/(other)'],
    ['a phone number split on dots', '/loader/415.555.0123.js', '/loader/(other).js'],
    ['a phone number name', '/loader/4155550123.js', '/loader/(other).js'],
    ['an address with an @ split on dots', '/loader/alice@b.smith', '/loader/(other)'],
    ['a key=value name whose last word looks like an extension', '/loader/uid=12345678.alice', '/loader/(other)'],
    ['a name with a percent escape keeps no extension', '/loader/a%40b.js', '/loader/(other)'],
    ['a value-like folder', `/${SEGMENT_HEX}/lib.js`, '/(other)/lib.js'],
    ['a plain name keeps its extension', '/gtag/js', '/gtag/js'],
    ['a name with a dotted word stays readable', '/loader/app.bundle', '/loader/app.bundle'],
    ['a name with a version suffix stays readable', '/loader/sdk.v2', '/loader/sdk.v2'],
    ['a plain name with a plain extension stays readable', '/loader/app.min.js', '/loader/app.min.js'],
  ];
  test.each(cases)('%s', (_name, path, shown) => {
    const r = judge([req(`https://${SGTM}${path}?id=G-PWTEST0001&email=fake.person%40example.com#frag`)], [404])!;
    expect(r.message).toBe(`1 tag script load answered an error: ${SGTM}${shown} 404 x1.`);
    for (const leak of ['G-PWTEST0001', 'fake.person', 'frag', '?', SEGMENT_HEX, '4155550123', 'alice', '12345678']) expect(r.message).not.toContain(leak);
  });
});

describe('as a built-in check', () => {
  const scenarioText = (builtins = '') => `start: /\noptions: { serverHosts: [${SGTM}]${builtins} }\nexpect: { must: [] }\n`;
  const records = () => {
    const a = req(`https://${SGTM}/gtag/js`);
    const b = req(`https://${SGTM}/gtag/js`);
    return [a, b, res(a, 404), res(b, 404)];
  };
  const NAME = 'builtin: tagScriptFailed';

  test('it is a built-in name and warns by default, so the run passes with one warning', () => {
    expect(BUILTIN_NAMES).toContain('tagScriptFailed');
    const results = evaluate(records(), parseScenario(scenarioText()));
    const r = results.find((x) => x.expectation === NAME)!;
    expect(r).toMatchObject({ pass: false, severity: 'warn' });
  });

  test('options.builtins.tagScriptFailed: fail raises it', () => {
    const results = evaluate(records(), parseScenario(scenarioText(', builtins: { tagScriptFailed: fail }')));
    expect(results.find((x) => x.expectation === NAME)).toMatchObject({ pass: false, severity: 'fail' });
  });

  test('a run that loaded no such script has no result', () => {
    const own = req('https://www.shop.example/a.js');
    const results = evaluate([own, res(own, 404)], parseScenario(scenarioText()));
    expect(results.some((x) => x.expectation === NAME)).toBe(false);
  });
});

describe('loads the browser blocked', () => {
  const blocked = (url: string, over: Partial<Request> = {}) => req(url, { failure: 'net::ERR_BLOCKED_BY_ORB', ...over });

  test('a blocked load with no response counts as loaded and failed, labelled with its count', () => {
    const a = blocked(`https://${SGTM}/gtm.js?id=GTM-PWTEST1`);
    const b = blocked(`https://${SGTM}/gtm.js?id=GTM-PWTEST1`);
    const ok = req(`https://${SGTM}/a.js`);
    const r = judge([a, b, ok], [0, 0, 200])!;
    expect(r.pass).toBe(false);
    expect(r.message).toBe(`2 tag script loads failed to load: ${SGTM}/gtm.js blocked by the browser, status unknown x2.`);
    expect(r.evidence).toEqual([a.id, b.id]);
  });

  test('a stubbed load with its synthetic 200 is not counted, in the total or the host list', () => {
    const stubbed = req(`https://${SGTM}/a.js`, { outcome: 'stubbed' });
    const real = req('https://connect.facebook.net/en_US/fbevents.js');
    expect(judge([stubbed, real], [200, 200])).toEqual({ pass: true, evidence: [], message: 'All 1 tag script load answered: connect.facebook.net x1.' });
  });

  test.each([
    ['another network code', req(`https://${SGTM}/a.js`, { failure: 'net::ERR_CONNECTION_REFUSED' })],
    ['a stubbed load', blocked(`https://${SGTM}/a.js`, { outcome: 'stubbed' })],
    ['a blocked load of another resource type', blocked(`https://${SGTM}/a.js`, { resourceType: 'other' })],
  ])('%s is left out', (_name, r) => {
    expect(judge([r], [0])).toBeUndefined();
  });

  test('the pass message names up to five hosts by count, then how many more', () => {
    const hosts = ['www.googletagmanager.com', 'connect.facebook.net', 's.pinimg.com', 'snap.licdn.com', 'bat.bing.com', 'www.redditstatic.com'];
    const requests = [...Array(8).fill(hosts[0]!), ...hosts.slice(1)].map((h: string) => req(`https://${h}/a.js`));
    const r = judge(requests, requests.map(() => 200), [])!;
    expect(r.message.startsWith('All 13 tag script loads answered: www.googletagmanager.com x8, ')).toBe(true);
    expect(r.message).toMatch(/, and 1 more host.$/);
    expect(r.message.split(', ').length).toBe(6);
  });
});
