import { newId, type TagReport } from '@tagreeve/core';
import { describe, expect, test } from 'vitest';
import { evaluate } from './evaluate.ts';
import { parseScenario } from './scenario.ts';
import { isValueSegment } from '@tagreeve/decoders';
import { evaluateTagRule, expectedTagsOf, SERVER_CONTAINER_IDLE_MESSAGE, listWithMore, maskTagName, summarizeTags } from './tags.ts';

const runId = newId('run');

function report(over: Partial<TagReport> & { tags: TagReport['tags'] }): TagReport {
  return { type: 'tagReport', id: newId('tagReport'), runId, stepId: null, container: 'GTM-PWTEST1', side: 'web', t: 100, event: 'gtm.js', gtmUniqueEventId: 1, ...over };
}

const tag = (id: string, name: string | null, status = 'success') => ({ id, name, status, executionTime: 1 });

const OVERRIDE = { container: 'GTM-PWTEST1', gtmPreview: 'env-1', gtmAuth: '[redacted]', applied: [], expectedTags: [{ id: '13', name: 'Meta - PageView' }, { id: '45', name: 'GA4 - Purchase' }] };

function run(rules: string, records: unknown[], override: unknown = null) {
  const scenario = parseScenario(`start: /\nsteps:\n  - visit: /\n    label: go\nexpect:\n${rules}`);
  return evaluate([{ type: 'run', id: runId, networkMode: 'stub', gtmOverride: override }, ...records] as never, scenario);
}

const REPORTS = [
  report({ event: 'gtm.js', tags: [tag('11', 'GA4 - Config'), tag('13', null, 'failure'), tag('14', null)] }),
  report({ event: 'purchase', t: 300, tags: [tag('11', 'GA4 - Config'), tag('77', 'GA4 - Workspace Only')] }),
];

test('an id rule passes on a matching entry and cites the report', () => {
  const [r] = run('  must:\n    - { tag: { id: 77 } }\n', REPORTS);
  expect(r).toMatchObject({ pass: true, evidence: [REPORTS[1]!.id] });
});

test('an id rule that matches nothing fails, and mustNot passes', () => {
  expect(run('  must:\n    - { tag: { id: "45" } }\n', REPORTS)[0]!.pass).toBe(false);
  expect(run('  mustNot:\n    - { tag: { id: "45" } }\n', REPORTS)[0]!.pass).toBe(true);
});

test('count counts entries over reports', () => {
  expect(run('  must:\n    - { tag: { id: "11" }, count: 2 }\n', REPORTS)[0]!.pass).toBe(true);
  expect(run('  must:\n    - { tag: { id: "11" }, count: 3 }\n', REPORTS)[0]!.pass).toBe(false);
});

test('event narrows to the reports of that dataLayer event', () => {
  expect(run('  must:\n    - { tag: { id: "77", event: gtm.js } }\n', REPORTS)[0]!.pass).toBe(false);
  expect(run('  must:\n    - { tag: { id: "77", event: "pur*" } }\n', REPORTS)[0]!.pass).toBe(true);
});

test('status defaults to any and a list narrows it', () => {
  expect(run('  mustNot:\n    - { tag: { id: "13" } }\n', REPORTS)[0]!.pass).toBe(false);
  expect(run('  mustNot:\n    - { tag: { id: "13", status: success } }\n', REPORTS)[0]!.pass).toBe(true);
  expect(run('  must:\n    - { tag: { id: "13", status: [failure, timeout] } }\n', REPORTS)[0]!.pass).toBe(true);
});

test('container and side narrow the reports, and no report there is noTagReports', () => {
  expect(run('  must:\n    - { tag: { id: "11", container: GTM-PWNOVER } }\n', REPORTS)[0]).toMatchObject({ pass: false, note: 'noTagReports' });
  expect(run('  mustNot:\n    - { tag: { id: "11", side: server } }\n', REPORTS)[0]).toMatchObject({ pass: false, note: 'noServerTagReports' });
  expect(run('  must:\n    - { tag: { id: "11", side: web, container: GTM-PWNOVER } }\n', REPORTS)[0]).toMatchObject({ pass: false, note: 'noTagReports' });
  expect(run('  must:\n    - { tag: { id: "11", side: web } }\n', REPORTS)[0]!.pass).toBe(true);
});

test('a run with no reports at all cannot evaluate a tag rule, in must and mustNot', () => {
  for (const kind of ['must', 'mustNot']) expect(run(`  ${kind}:\n    - { tag: { id: "11" } }\n`, [])[0]).toMatchObject({ pass: false, note: 'noTagReports' });
});

test('after starts at the step end and from at its start', () => {
  const step = { type: 'step', id: newId('step'), runId, index: 0, kind: 'visit', label: 'go', startedAt: 200, endedAt: 250, status: 'ok' };
  expect(run('  must:\n    - { tag: { id: "11" }, after: go }\n', [step, ...REPORTS])[0]).toMatchObject({ pass: true, evidence: [REPORTS[1]!.id] });
  expect(run('  must:\n    - { tag: { id: "13" }, after: go }\n', [step, ...REPORTS])[0]!.pass).toBe(false);
  expect(run('  must:\n    - { tag: { id: "13" }, from: go }\n', [{ ...step, startedAt: 50 }, ...REPORTS])[0]!.pass).toBe(true);
});

test('a name pattern matches the report name, and expectedTags fills a missing one', () => {
  expect(run('  must:\n    - { tag: { name: "GA4 - *" } }\n', REPORTS)[0]!.pass).toBe(true);
  const filled = run('  mustNot:\n    - { tag: { name: "Meta *" } }\n', REPORTS, OVERRIDE)[0]!;
  expect(filled).toMatchObject({ pass: false, evidence: [REPORTS[0]!.id] });
  expect(filled.message).toContain('13 Meta - PageView');
});

test('a name pattern on a tag with no name anywhere cannot be evaluated when the verdict depends on it', () => {
  const must = run('  must:\n    - { tag: { name: "X *" } }\n', REPORTS, OVERRIDE)[0]!;
  expect(must).toMatchObject({ pass: false, note: 'tagNameUnknown', evidence: [REPORTS[0]!.id] });
  expect(run('  mustNot:\n    - { tag: { name: "X *" } }\n', REPORTS, OVERRIDE)[0]).toMatchObject({ pass: false, note: 'tagNameUnknown' });
  expect(run('  must:\n    - { tag: { name: "GA4 - Config" } }\n', REPORTS, OVERRIDE)[0]).toMatchObject({ pass: true });
  expect(run('  must:\n    - { tag: { name: "X *" } }\n', REPORTS)[0]).toMatchObject({ note: 'tagNameUnknown' });
});

test('an exact count with unnamed entries and no named match cannot be evaluated', () => {
  const unnamed = [report({ tags: [tag('13', null), tag('14', null)] })];
  expect(run('  must:\n    - { tag: { name: "GA4*" }, count: 1 }\n', unnamed)[0]).toMatchObject({ pass: false, note: 'tagNameUnknown' });
});

const UNNAMED = [
  report({ tags: [tag('13', null, 'failure'), tag('14', null)] }),
  report({ side: 'server', tags: [tag('21', null), tag('22', null, 'failure')] }),
  report({ side: 'server', tags: [tag('21', null)] }),
];
const SERVER_IDS = [UNNAMED[1]!.id, UNNAMED[2]!.id];

test('a bare * name glob counts entries with no name', () => {
  const must = run('  must:\n    - { tag: { name: "*", side: server } }\n', UNNAMED)[0]!;
  expect(must).toMatchObject({ pass: true, evidence: SERVER_IDS });
  expect(must.note).toBeUndefined();
  expect(must.message).toMatch(/\b21\b/);
  expect(must.message).not.toMatch(/null|undefined/);
  expect(run('  must:\n    - { tag: { name: "*", side: server }, count: 3 }\n', UNNAMED)[0]).toMatchObject({ pass: true });
  expect(run('  must:\n    - { tag: { name: "*", side: server }, count: 2 }\n', UNNAMED)[0]).toMatchObject({ pass: false });
  expect(run('  must:\n    - { tag: { name: "*" }, count: 5 }\n', UNNAMED)[0]).toMatchObject({ pass: true });
});

test('a bare * mustNot fails with entries left, and ** acts like *', () => {
  const [r] = run('  mustNot:\n    - { tag: { name: "*", side: server } }\n', UNNAMED);
  expect(r).toMatchObject({ pass: false, evidence: SERVER_IDS });
  expect(r!.note).toBeUndefined();
  expect(run('  mustNot:\n    - { tag: { name: "**" } }\n', UNNAMED)[0]).toMatchObject({ pass: false });
  expect(run('  must:\n    - { tag: { name: "**" }, count: 5 }\n', UNNAMED)[0]).toMatchObject({ pass: true });
  expect(run('  must:\n    - { tag: { name: "**", status: failure }, count: 2 }\n', UNNAMED)[0]).toMatchObject({ pass: true });
});

test('a glob that is not only * still needs a name', () => {
  for (const name of ['X *', '*x']) expect(run(`  must:\n    - { tag: { name: "${name}" } }\n`, UNNAMED)[0]).toMatchObject({ pass: false, note: 'tagNameUnknown' });
  expect(run('  mustNot:\n    - { tag: { name: "*x", side: server } }\n', UNNAMED)[0]).toMatchObject({ note: 'tagNameUnknown' });
});

test('an id rule is the same on unnamed entries', () => {
  expect(run('  must:\n    - { tag: { id: "14" } }\n', UNNAMED)[0]).toMatchObject({ pass: true, evidence: [UNNAMED[0]!.id] });
  expect(run('  mustNot:\n    - { tag: { id: "21" } }\n', UNNAMED)[0]).toMatchObject({ pass: false, evidence: SERVER_IDS });
});

test('names in a message are masked and the email never appears', () => {
  const records = [report({ tags: [tag('88', 'Lead - pw-fixture@example.com')] })];
  const [r] = run('  mustNot:\n    - { tag: { id: "88" } }\n', records);
  expect(r!.pass).toBe(false);
  expect(r!.message).toContain('88 (other)');
  expect(JSON.stringify(r)).not.toContain('pw-fixture');
});

test('summarizeTags lists fired tags with names, statuses and the expected tags that did not fire', () => {
  const summary = summarizeTags(REPORTS, { container: 'GTM-PWTEST1', tags: OVERRIDE.expectedTags })!;
  expect(summary['GTM-PWTEST1']).toEqual({
    reports: 2,
    fired: [
      { id: '11', name: 'GA4 - Config', nameFrom: 'report', count: 2, statuses: { success: 2 } },
      { id: '13', name: 'Meta - PageView', nameFrom: 'expectedTags', count: 1, statuses: { failure: 1 } },
      { id: '14', name: null, nameFrom: null, count: 1, statuses: { success: 1 } },
      { id: '77', name: 'GA4 - Workspace Only', nameFrom: 'report', count: 1, statuses: { success: 1 } },
    ],
    notFired: [{ id: '45', name: 'GA4 - Purchase' }],
    side: 'web',
  });
});

test('summarizeTags: a container with no report has one shape, and notFired is null without a comparison', () => {
  expect(summarizeTags([], { container: 'GTM-PWTEST1', tags: [] })).toEqual({ 'GTM-PWTEST1': { reports: 0, hint: 'tagreeve template web --json', side: 'web' } });
  expect(summarizeTags([], undefined)).toBeUndefined();
  const other = summarizeTags(REPORTS, { container: 'GTM-PWNOVER', tags: [{ id: '1', name: null }] })!;
  expect(other['GTM-PWTEST1']).toMatchObject({ notFired: null });
  expect(other['GTM-PWNOVER']).toEqual({ reports: 0, hint: 'tagreeve template web --json', side: 'web' });
  expect((summarizeTags(REPORTS, { container: 'GTM-PWTEST1', tags: [] })!['GTM-PWTEST1'] as { notFired: unknown }).notFired).toEqual([]);
});

test('summarizeTags masks an email name and a strange status, and keeps [redacted]', () => {
  const records = [report({ tags: [tag('88', 'Lead - pw-fixture@example.com', 'pw-fixture@example.com'), tag('89', '[redacted]')] })];
  const out = JSON.stringify(summarizeTags(records, undefined));
  expect(out).not.toContain('pw-fixture');
  expect(out).toContain('"name":"(other)"');
  expect(out).toContain('"name":"[redacted]"');
});

const LEAK_NAMES = [
  'Thanks /checkouts/c/0f3e9a7b2c1d4e5f6a7b8c9d0e1f2a3b/thank-you',
  'Order=0f3e9a7b2c1d4e5f6a7b8c9d0e1f2a3b',
  '/web-pixels/sandbox/modern/checkouts/c/0f3e9a7b2c1d4e5f6a7b8c9d0e1f2a3b/thank-you',
  'Order gid://shopify/Order/5551234567890',
];

const TOKEN = '0f3e9a7b2c1d4e5f6a7b8c9d0e1f2a3b';
const JOINED_NAMES = [`Thanks.${TOKEN}`, `thanks_${TOKEN}`, `(${TOKEN})`];

test.each(JOINED_NAMES)('maskTagName masks a token joined to a word: %s', (name) => {
  expect(name).toContain(TOKEN);
  expect(maskTagName(name)).toBe('(other)');
});

test.each(LEAK_NAMES)('maskTagName masks a checkout token or a GID: %s', (name) => {
  expect(maskTagName(name)).toBe('(other)');
});

const SPLIT_NAMES = [
  'Order 12345.67890',
  'Ref 123.456.789',
  'x 12345_67890',
  'Ord 123.45678',
  'c 1234.5678.9012',
  'Ord (12345)67890',
  'Order aB3dE5fG7hJ_kL9mN1pQ3rS',
  'Token abcDEF123_ghiJKL456_mnoPQR789',
];

test.each(SPLIT_NAMES)('maskTagName still masks a value that a finer split would cut up: %s', (name) => {
  expect(name.split(/[\s/=:?&#|,;]+/).some((part) => isValueSegment(part))).toBe(true);
  expect(maskTagName(name)).toBe('(other)');
});

test('maskTagName keeps a name with an underscore or a dot', () => {
  expect(maskTagName('GA4 page_view')).toBe('GA4 page_view');
  expect(maskTagName('GA4 v2.1')).toBe('GA4 v2.1');
});

test('maskTagName keeps an ordinary name', () => {
  expect(maskTagName('GA4 - Config / Purchase: v2')).toBe('GA4 - Config / Purchase: v2');
});

test('summarizeTags masks a checkout token and a GID in a name', () => {
  const records = [report({ tags: LEAK_NAMES.map((name, i) => tag(String(90 + i), name)) })];
  const out = JSON.stringify(summarizeTags(records, undefined));
  expect(out).not.toContain('0f3e9a7b');
  expect(out).not.toContain('5551234567890');
});

test('only web reports count for notFired', () => {
  const server = report({ side: 'server', tags: [tag('45', 'GA4 - Purchase')] });
  const summary = summarizeTags([...REPORTS, server], { container: 'GTM-PWTEST1', tags: OVERRIDE.expectedTags })!;
  expect((summary['GTM-PWTEST1'] as { notFired: unknown }).notFired).toEqual([{ id: '45', name: 'GA4 - Purchase' }]);
});

test('web and server reports of one container are two entries, and the hint is web only', () => {
  const server = report({ side: 'server', tags: [tag('45', 'GA4 - Purchase')] });
  const other = report({ side: 'server', container: 'GTM-PWNOVER', tags: [tag('99', null)] });
  const summary = summarizeTags([...REPORTS, server, other], { container: 'GTM-PWTEST1', tags: OVERRIDE.expectedTags })!;
  expect(Object.keys(summary).sort()).toEqual(['GTM-PWNOVER/server', 'GTM-PWTEST1', 'GTM-PWTEST1/server']);
  expect(summary['GTM-PWTEST1']).toMatchObject({ side: 'web', reports: 2 });
  expect(summary['GTM-PWTEST1/server']).toMatchObject({ side: 'server', reports: 1, notFired: null, fired: [{ id: '45', count: 1 }] });
  expect(summary['GTM-PWNOVER/server']).toMatchObject({ side: 'server', reports: 1 });
  const only = summarizeTags([server], { container: 'GTM-PWTEST1', tags: OVERRIDE.expectedTags })!;
  expect(only['GTM-PWTEST1']).toEqual({ reports: 0, hint: 'tagreeve template web --json', side: 'web' });
  expect(only['GTM-PWTEST1/server']).not.toHaveProperty('hint');
});

test.each(['thanks-', 'x~', 'thanks!', 'thanks$', 'thanks^'])('maskTagName masks a hex token after %s', (prefix) => {
  const name = `${prefix}${'deadbeef'.repeat(4)}`;
  expect(name).toContain('deadbeef'.repeat(4));
  expect(maskTagName(name)).toBe('(other)');
});

test('maskTagName keeps GA4 page_view', () => {
  expect(maskTagName('GA4 page_view')).toBe('GA4 page_view');
});

test('expectedTagsOf reads the run override, and is undefined without one', () => {
  expect(expectedTagsOf(undefined)).toBeUndefined();
  expect(expectedTagsOf({ gtmOverride: null })).toBeUndefined();
  expect(expectedTagsOf({})).toBeUndefined();
  expect(expectedTagsOf({ gtmOverride: OVERRIDE })).toEqual({ container: 'GTM-PWTEST1', tags: OVERRIDE.expectedTags });
});

test.each([
  [[], ''],
  [['a'], 'a'],
  [['a', 'b', 'c'], 'a, b, c'],
  [['a', 'b', 'c', 'd'], 'a, b, c and 1 more'],
  [['a', 'b', 'c', 'd', 'e', 'f'], 'a, b, c and 3 more'],
])('listWithMore(%j, 3) is %j', (items, shown) => {
  expect(listWithMore(items, 3)).toBe(shown);
});

test('a server rule with no server report says the container ran only when it did', () => {
  const rule = parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { tag: { id: "11", side: server } }\n').expect.must[0]!;
  const old = 'cannot evaluate: no tag report from any container on the server side.';
  const ran = evaluateTagRule(rule, { reports: [], expected: undefined, serverContainerRan: true });
  expect(ran).toMatchObject({ pass: false, note: 'noServerTagReports' });
  expect(ran.message).toMatch(/\bran\b/i);
  expect(ran.message).toMatch(/preview/i);
  expect(ran.message).toMatch(/published/i);
  for (const serverContainerRan of [false, undefined]) {
    const out = evaluateTagRule(rule, { reports: [], expected: undefined, serverContainerRan });
    expect(out).toMatchObject({ pass: false, note: 'noServerTagReports', message: old });
  }
  const web = parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { tag: { id: "11", side: web } }\n').expect.must[0]!;
  expect(evaluateTagRule(web, { reports: [], expected: undefined, serverContainerRan: true })).toMatchObject({ note: 'noTagReports' });
});

describe('a server rule when no request reached the container', () => {
  const server = parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { tag: { id: "11", side: server } }\n').expect.must[0]!;
  const IDLE = 'cannot evaluate: no request reached the server container, so there is no tag report from any container on the server side. Check that options.serverHosts names the host the site sends to.';
  const RAN = 'cannot evaluate: the server container ran and sent no tag report from any container on the server side. The likely cause is a config that serves the published version, not the workspace preview.';
  const input = { reports: [], expected: undefined, serverContainerRan: true, serverContainerIdle: true };

  test('the idle message starts with the exported constant and the ran message does not', () => {
    expect(SERVER_CONTAINER_IDLE_MESSAGE).toBe('cannot evaluate: no request reached the server container');
    expect(evaluateTagRule(server, input).message?.startsWith(SERVER_CONTAINER_IDLE_MESSAGE)).toBe(true);
    expect(evaluateTagRule(server, { reports: [], expected: undefined, serverContainerRan: true }).message?.startsWith(SERVER_CONTAINER_IDLE_MESSAGE)).toBe(false);
  });

  test('gives the idle message, with no cause named', () => {
    const out = evaluateTagRule(server, input);
    expect(out).toMatchObject({ pass: false, note: 'noServerTagReports', message: IDLE });
    expect(out.message).not.toContain('published');
    expect(out.message).not.toContain('reject cell');
  });

  test('a reject cell adds one sentence at the end', () => {
    expect(evaluateTagRule(server, { ...input, rejectCell: true }).message).toBe(`${IDLE} A reject cell may send nothing by design.`);
  });

  test('without the idle flag the container-ran message stays', () => {
    const { serverContainerIdle, ...without } = input;
    expect(serverContainerIdle).toBe(true);
    expect('serverContainerIdle' in without).toBe(false);
    expect(evaluateTagRule(server, without)).toMatchObject({ pass: false, note: 'noServerTagReports', message: RAN });
  });

  test('a web rule keeps noTagReports', () => {
    const web = parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { tag: { id: "11", side: web } }\n').expect.must[0]!;
    expect(evaluateTagRule(web, input)).toMatchObject({ note: 'noTagReports' });
  });
});
