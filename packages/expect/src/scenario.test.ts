import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { README_QUICKSTART_SCENARIO, README_SCENARIO } from './readme-scenario.ts';
import { GTM_TAG_STATUSES } from '@tagreeve/core';
import { DATALAYER_NAME_PATTERN, isDataLayerName, NEVER_TRAPPED_NAMES, parseScenario, ScenarioError, type ScenarioOptions } from './scenario.ts';
import { VALUE_CLASSES } from './value-class.ts';

test('parses host lists in options and rejects bad entries', () => {
  const s = parseScenario("start: /\noptions: { firstPartyHosts: ['i.guim.co.uk', '*.shopifycdn.com'], allowUnknownDestination: ['cdn.example.net'] }");
  expect(s.options).toEqual({ firstPartyHosts: ['i.guim.co.uk', '*.shopifycdn.com'], allowUnknownDestination: ['cdn.example.net'] });
  expect(() => parseScenario("start: /\noptions: { firstPartyHosts: ['https://a.com/x'] }")).toThrow(/firstPartyHosts/);
  expect(() => parseScenario("start: /\noptions: { allowUnknownDestination: 'yes' }")).toThrow(/allowUnknownDestination/);
});

test('parses the README quick start scenario', () => {
  const s = parseScenario(README_QUICKSTART_SCENARIO);
  expect(s.steps[0]).toMatchObject({ kind: 'consent' });
  expect(s.expect.mustNot[0]).toMatchObject({ before: 'consent' });
  expect(s.options.allowUnknownDestination).toBeUndefined();
});

function errorOf(text: string): string {
  try {
    parseScenario(text);
  } catch (e) {
    expect(e).toBeInstanceOf(ScenarioError);
    return (e as Error).message;
  }
  throw new Error('expected a ScenarioError');
}

test('parses the README example', () => {
  const s = parseScenario(README_SCENARIO);
  expect(s.start).toBe('/products/{product}');
  expect(s.steps.map((x) => x.kind)).toEqual(['consent', 'wait', 'visit']);
  expect(s.steps[1]).toMatchObject({ kind: 'wait', value: 4000 });
  expect(s.expect.mustNot).toHaveLength(2);
  expect(s.expect.mustNot[0]).toMatchObject({ before: 'consent', filter: { vendor: ['meta', 'google-ads'] } });
  expect(s.expect.mustNot[1]!.filter).toMatchObject({ vendor: ['ga4'], ids: { user_id: 'present' }, consent: { analytics: 'denied' } });
  expect(s.expect.must[0]).toMatchObject({ count: { op: '>=', n: 2 }, filter: { event: ['page_view'] } });
});

test('accepts nested filter groups, page matches, in, after, options and all step kinds', () => {
  const s = parseScenario(`
start: /
steps:
  - visit: /
  - click: "#buy"
  - fill: { "input[name=email]": email }
  - consent: accept
  - wait: 500ms
  - addToCart: "button.add"
  - evaluate: "window.x = 1"
  - checkpoint: after-accept
  - handoff: pay by hand
expect:
  must:
    - vendor: meta
      ids: { em: present }
      consent: { ads: granted }
      params: { ev: Purchase }
      page: { matches: "^http://localhost" }
      in: epoch(granted)
      after: after-accept
      identity.hashesMatch: true
      count: 0
      host: [localhost]
      outcome: stubbed
      transport: image
options: { network: server, seed: 7, consentTimeout: 10s, graceWindow: 100ms, allowUnknownDestination: true }
`);
  expect(s.steps).toHaveLength(9);
  expect(s.expect.must[0]).toMatchObject({ inEpoch: 'granted', after: 'after-accept', hashesMatch: true, count: { op: '=', n: 0 } });
  expect(s.expect.must[0]!.filter.page).toEqual({ matches: '^http://localhost' });
  expect(s.options).toEqual({ network: 'server', seed: 7, consentTimeout: 10_000, graceWindow: 100, allowUnknownDestination: true });
});

test('parses counts', () => {
  const s = parseScenario(`start: /\nexpect:\n  must:\n    - { vendor: ga4, count: "<3" }\n    - { vendor: ga4, count: 2 }\n`);
  expect(s.expect.must.map((r) => r.count)).toEqual([{ op: '<', n: 3 }, { op: '=', n: 2 }]);
});

test('accepts meta-sgtm as a vendor', () => {
  const s = parseScenario(`start: /\nexpect:\n  must:\n    - { vendor: meta-sgtm, count: 2 }\n`);
  expect(s.expect.must[0]!.filter.vendor).toEqual(['meta-sgtm']);
});

test('names the line and key of an unknown filter', () => {
  const msg = errorOf(`start: /\nexpect:\n  must:\n    - vendor: ga4\n      colour: red\n`);
  expect(msg).toContain('line 5');
  expect(msg).toContain('expect.must[0].colour');
});

test('shows a dataLayer selector key that looks like a value as (other)', () => {
  const text = `start: /\nexpect:\n  must:\n    - { dataLayer: { event: purchase, "buyer@example.test": 1 } }`;
  expect(text).toContain('buyer@example.test');
  const msg = errorOf(text);
  expect(msg).toContain('(other)');
  expect(msg).toContain('unknown key');
  expect(msg).not.toContain('buyer@example.test');
  expect(errorOf(`start: /\nexpect:\n  must:\n    - { dataLayer: { event: purchase, colour: red } }`)).toMatch(/colour/);
});

test('names the key own line for a masked dataLayer key', () => {
  const msg = errorOf(`start: /\nexpect:\n  must:\n    - dataLayer:\n        event: purchase\n        "buyer@example.test": 1\n`);
  expect(msg).toMatch(/line 6: expect\.must\[0\]\.dataLayer\.\(other\): unknown key/);
});

test('names the line of a bad consent value', () => {
  const msg = errorOf(`start: /\nexpect:\n  mustNot:\n    - { vendor: ga4, consent.analytics: maybe }\n`);
  expect(msg).toMatch(/line 4: expect\.mustNot\[0\]\.consent\.analytics: must be one of granted, denied, unknown/);
});

test('rejects an unknown step and a multi-key step', () => {
  expect(errorOf(`start: /\nsteps:\n  - dance: now\n`)).toMatch(/line 3: steps\[0\]\.dance: unknown step/);
  expect(errorOf(`start: /\nsteps:\n  - { visit: /, click: a }\n`)).toMatch(/line 3: steps\[0\]: a step is a mapping with exactly one key/);
});

test('rejects a bad duration, consent answer and network', () => {
  expect(errorOf(`start: /\nsteps:\n  - wait: [soon]\n`)).toContain('steps[0].wait');
  expect(errorOf(`start: /\nsteps:\n  - consent: maybe\n`)).toContain('steps[0].consent');
  expect(errorOf(`start: /\noptions:\n  network: fast\n`)).toMatch(/line 3: options\.network/);
});

test('options.network accepts stub and server and refuses live', () => {
  expect(parseScenario(`start: /\noptions:\n  network: stub\nsteps:\n  - visit: /\n`).options.network).toBe('stub');
  expect(parseScenario(`start: /\noptions:\n  network: server\nsteps:\n  - visit: /\n`).options.network).toBe('server');
  expect(errorOf(`start: /\noptions:\n  network: live\nsteps:\n  - visit: /\n`)).toContain('options.network: live is not allowed in a scenario. Pass --network live on the command line.');
  expect(errorOf(`start: /\noptions:\n  network: fast\nsteps:\n  - visit: /\n`)).toMatch(/must be one of stub, server$/m);
});

test('requires start and rejects unknown top-level keys', () => {
  expect(errorOf(`steps: []\n`)).toContain('start: required');
  expect(errorOf(`start: /\nexpects: {}\n`)).toContain('line 2: expects: unknown key');
});

test('rejects a variable that is not defined', () => {
  expect(errorOf(`start: /products/{product}\n`)).toContain('uses {product}');
});

test('rejects count under mustNot, hashesMatch under mustNot, before with in, bad regex, bad epoch', () => {
  expect(errorOf(`start: /\nexpect:\n  mustNot:\n    - { vendor: ga4, count: 2 }\n`)).toContain('only valid under must');
  expect(errorOf(`start: /\nexpect:\n  mustNot:\n    - { vendor: ga4, identity.hashesMatch: true }\n`)).toContain('only valid under must');
  expect(errorOf(`start: /\nexpect:\n  must:\n    - { vendor: ga4, before: consent, in: epoch(denied) }\n`)).toContain('either before or in');
  expect(errorOf(`start: /\nexpect:\n  must:\n    - { page: { matches: "(" } }\n`)).toContain('invalid regular expression');
  expect(errorOf(`start: /\nexpect:\n  must:\n    - { in: epoch(label=nope) }\n`)).toContain('epoch(label=<label>)');
  expect(parseScenario(`start: /\nexpect:\n  must:\n    - { in: epoch(label=withdrawn) }\n`).expect.must[0]?.inEpoch).toBe('label=withdrawn');
  expect(errorOf(`start: /\nexpect:\n  must:\n    - { in: epoch(nope) }\n`)).toContain('epoch(undecided)');
  expect(errorOf(`start: /\nexpect:\n  must:\n    - { count: lots }\n`)).toContain('expect.must[0].count');
});

test('reports YAML syntax errors with a line', () => {
  expect(errorOf(`start: /\nsteps: [\n`)).toMatch(/^line \d+:/);
});

test('reports every problem at once', () => {
  const err = (() => {
    try {
      parseScenario(`start: /\nsteps:\n  - dance: 1\n  - wait: [x]\n`);
    } catch (e) {
      return e as ScenarioError;
    }
    throw new Error('expected error');
  })();
  expect(err.issues).toHaveLength(2);
});

test('boolean ids filters mean present and absent', () => {
  const s = parseScenario('start: /\nexpect:\n  mustNot:\n    - { vendor: ga4, ids.user_id: true, ids.client_id: false }');
  expect(s.expect.mustNot[0]!.filter.ids).toEqual({ user_id: 'present', client_id: 'absent' });
});

test('a wait that starts with a digit must be a duration', () => {
  for (const bad of ['4sec', '4 seconds', '10x']) expect(errorOf(`start: /\nsteps:\n  - wait: ${bad}\n`)).toContain('is not a duration');
  expect(parseScenario('start: /\nsteps:\n  - wait: 4s\n').steps[0]).toMatchObject({ value: 4000 });
  expect(parseScenario('start: /\nsteps:\n  - wait: "#x"\n').steps[0]).toMatchObject({ value: { selector: '#x' } });
});

test('step labels: written, default, duplicate and checked by after', () => {
  const s = parseScenario('start: /\nsteps:\n  - visit: /cart\n    label: cart\n  - click: "#go"\n  - wait: "#x"\n');
  expect(s.steps.map((x) => x.label)).toEqual(['cart', 'click-2', 'wait-3']);
  expect(s.steps[2]).toMatchObject({ kind: 'wait', value: { selector: '#x' } });
  expect(parseScenario('start: /\nsteps:\n  - checkpoint: end\n').steps[0]!.label).toBe('end');
  expect(errorOf('start: /\nsteps:\n  - { visit: /a, label: x }\n  - { visit: /b, label: x }\n')).toContain('duplicate step label "x"');
  expect(errorOf('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { vendor: ga4, after: nope }\n')).toMatch(/is not a step label.*visit-1/);
  expect(errorOf('start: /\nsteps:\n  - { visit: /a, label: start }\n')).toContain('duplicate step label "start"');
  expect(parseScenario('start: /\nexpect:\n  must:\n    - { vendor: ga4, after: start }\n').expect.must).toHaveLength(1);
  expect(parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { vendor: ga4, after: visit-1 }\n').expect.must).toHaveLength(1);
  expect(parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { vendor: ga4, from: visit-1 }\n').expect.must[0]).toMatchObject({ from: 'visit-1' });
  expect(errorOf('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { vendor: ga4, from: nope }\n')).toMatch(/is not a step label/);
  expect(errorOf('start: /\nsteps:\n  - visit: /\nexpect:\n  must:\n    - { vendor: ga4, from: visit-1, after: visit-1 }\n')).toMatch(/use either from or after, not both/);
  expect(parseScenario('start: /\nsteps:\n  - visit: /\nexpect:\n  mustNot:\n    - { cookie: _a, from: visit-1 }\n').expect.mustNot[0]).toMatchObject({ from: 'visit-1' });
});

test('rejects an unknown vendor name', () => {
  expect(() => parseScenario('start: /\nexpect:\n  mustNot:\n    - { vendor: gaa4 }')).toThrow(/"gaa4" is not valid/);
  expect(() => parseScenario('start: /\nexpect:\n  must:\n    - { vendor: [ga4, sgtm, google-ads, meta] }')).not.toThrow();
});

test('warns when a fill value looks like a real email or phone', () => {
  const warn = (value: string) => parseScenario(`start: /\nsteps:\n  - fill: { "#f": "${value}" }`).warnings;
  expect(warn('jane.doe@gmail.com')).toHaveLength(1);
  expect(warn('+1 415 867 5309')).toHaveLength(1);
  expect(warn('jane@example.com')).toEqual([]);
  expect(warn('+12015550123')).toEqual([]);
  expect(warn('+447911123456')).toHaveLength(1);
  expect(warn('+447700900123')).toEqual([]);
  expect(warn('+442079460123')).toEqual([]);
  expect(warn('+441632960123')).toEqual([]);
  expect(warn('+441134960123')).toEqual([]);
  expect(warn('+447700901000')).toHaveLength(1);
  expect(warn('+46705550150')).toHaveLength(1);
  expect(warn('(201) 555-0123')).toEqual([]);
  expect(warn('+4685550123')).toHaveLength(1);
  expect(warn('+46701740620')).toEqual([]);
  expect(warn('hello')).toEqual([]);
  expect(warn('2026-10-29')).toEqual([]);
  expect(warn('4242 4242 4242 4242')).toEqual([]);
});

test('does not warn on the repo checkout scenarios', () => {
  for (const f of ['checkout.yml', 'checkout-reject.yml']) {
    const text = readFileSync(new URL(`../../../e2e/scenarios/${f}`, import.meta.url), 'utf8');
    expect(parseScenario(text).warnings).toEqual([]);
  }
});

test('skips card and password fields when warning about real data', () => {
  const text = 'start: /\nsteps:\n  - fill: { "#card-number": "4155550123", "#password": "415-867-5309" }';
  expect(parseScenario(text).warnings).toEqual([]);
});

test("built-in tracker vendors are valid vendor keys", () => {
  const s = parseScenario("start: /\nexpect:\n  mustNot:\n    - { vendor: [linkedin, microsoft-uet] }\n");
  expect(s.expect.mustNot[0]!.filter).toMatchObject({ vendor: ["linkedin", "microsoft-uet"] });
});

test('cartRequest is a regular expression', () => {
  expect(parseScenario("start: /\noptions: { cartRequest: '/api/basket/' }").options.cartRequest).toBe('/api/basket/');
  expect(() => parseScenario("start: /\noptions: { cartRequest: '(' }")).toThrow(/cartRequest/);
});

test('dataLayerNames is a short list of identifiers', () => {
  expect(parseScenario('start: /\noptions: { dataLayerNames: [myLayer, $dl, myLayer] }').options.dataLayerNames).toEqual(['myLayer', '$dl']);
  expect(() => parseScenario('start: /\noptions: { dataLayerNames: myLayer }')).toThrow(/dataLayerNames/);
  expect(() => parseScenario('start: /\noptions: { dataLayerNames: [] }')).toThrow(/dataLayerNames/);
  expect(() => parseScenario('start: /\noptions: { dataLayerNames: [1abc] }')).toThrow(/dataLayerNames/);
  expect(() => parseScenario('start: /\noptions: { dataLayerNames: ["a b"] }')).toThrow(/dataLayerNames/);
  expect(() => parseScenario('start: /\noptions: { dataLayerNames: ["a.b"] }')).toThrow(/dataLayerNames/);
  expect(() => parseScenario(`start: /\noptions: { dataLayerNames: [${'x'.repeat(65)}] }`)).toThrow(/dataLayerNames/);
  expect(parseScenario(`start: /\noptions: { dataLayerNames: [${'x'.repeat(64)}] }`).options.dataLayerNames).toHaveLength(1);
  for (const unsafe of ['location', 'Shopify', '__proto__', 'constructor', 'prototype']) expect(() => parseScenario(`start: /\noptions: { dataLayerNames: [${unsafe}] }`)).toThrow(/dataLayerNames/);
  const nine = Array.from({ length: 9 }, (_, i) => `n${i}`).join(', ');
  expect(() => parseScenario(`start: /\noptions: { dataLayerNames: [${nine}] }`)).toThrow(/at most|1 to 8/);
  const eight = Array.from({ length: 8 }, (_, i) => `n${i}`).join(', ');
  expect(parseScenario(`start: /\noptions: { dataLayerNames: [${eight}] }`).options.dataLayerNames).toHaveLength(8);
});

test('unloadGapIgnore is a list of event names or globs', () => {
  expect(parseScenario("start: /\noptions: { unloadGapIgnore: ['consent_*', item_added] }").options.unloadGapIgnore).toEqual(['consent_*', 'item_added']);
  expect(() => parseScenario('start: /\noptions: { unloadGapIgnore: consent_* }')).toThrow(/unloadGapIgnore/);
  expect(() => parseScenario("start: /\noptions: { unloadGapIgnore: [''] }")).toThrow(/unloadGapIgnore/);
});

test('a handoff string stays a string and has no until', () => {
  const s = parseScenario('start: /\nsteps:\n  - handoff: Pay\n');
  expect(s.steps[0]).toMatchObject({ kind: 'handoff', value: 'Pay' });
  expect(s.steps[0]).not.toHaveProperty('until');
});

test('a handoff mapping takes until, settle and timeout', () => {
  const s = parseScenario('start: /\nsteps:\n  - handoff: { text: Pay, until: { url: "/thank-you*" }, settle: 10s, timeout: 10m }\n');
  expect(s.steps[0]).toMatchObject({ kind: 'handoff', value: 'Pay', until: { url: { glob: '/thank-you*' } }, settle: 10_000, timeout: 600_000 });
});

test('settle is 5 seconds by default when until is set', () => {
  const s = parseScenario('start: /\nsteps:\n  - handoff: { text: Pay, until: { url: { matches: "^https://.*/ty$" } } }\n');
  expect(s.steps[0]).toMatchObject({ until: { url: { matches: '^https://.*/ty$' } }, settle: 5000 });
  expect(s.steps[0]).not.toHaveProperty('timeout');
});

test('until takes role, any and selector locators', () => {
  const role = parseScenario('start: /\nsteps:\n  - handoff: { text: Pay, until: { role: heading, name: Thank you } }\n').steps[0];
  expect(role).toMatchObject({ until: { locator: { role: 'heading', name: 'Thank you' } } });
  const any = parseScenario('start: /\nsteps:\n  - handoff: { text: Pay, until: { any: ["#a", "#b"] } }\n').steps[0];
  expect(any).toMatchObject({ until: { locator: { any: ['#a', '#b'] } } });
  const selector = parseScenario('start: /\nsteps:\n  - handoff: { text: Pay, until: { selector: "#ok" } }\n').steps[0];
  expect(selector).toMatchObject({ until: { locator: '#ok' } });
});

test('timeout works without until', () => {
  const s = parseScenario('start: /\nsteps:\n  - handoff: { text: Pay, timeout: 90s }\n');
  expect(s.steps[0]).toMatchObject({ timeout: 90_000 });
  expect(s.steps[0]).not.toHaveProperty('until');
});

test('handoff mapping errors', () => {
  const bad = (step: string) => errorOf(`start: /\nsteps:\n  - handoff: ${step}\n`);
  expect(bad('{ until: { url: "/x" } }')).toContain('text: must be a non-empty string');
  expect(bad('{ text: Pay, settle: 5s }')).toContain('settle: needs until');
  expect(bad('{ text: Pay, until: { url: "/x" }, settle: soon }')).toContain('settle: must be a duration');
  expect(bad('{ text: Pay, timeout: never }')).toContain('timeout: must be a duration');
  expect(bad('{ text: Pay, wait: 1 }')).toContain('unknown key');
  expect(bad('{ text: Pay, until: "/x" }')).toContain('until: must be a mapping');
  expect(bad('{ text: Pay, until: { url: "/x", role: link } }')).toContain('url cannot be combined');
  expect(bad('{ text: Pay, until: { url: "" } }')).toContain('until.url: must be a path glob');
  expect(bad('{ text: Pay, until: { url: { matches: "(" } } }')).toContain('not a valid regular expression');
  expect(bad('{ text: Pay, until: { url: { glob: "/x" } } }')).toContain('until.url: must be a path glob');
  expect(bad('{ text: Pay, until: { selector: "" } }')).toContain('until.selector');
  expect(bad('{ text: Pay, until: { role: Heading } }')).toContain('role');
  expect(bad('{ text: Pay, until: {} }')).toContain('role');
});

test('wait takes a url as a glob or a regular expression', () => {
  const s = parseScenario('start: /\nsteps:\n  - wait: { url: "/thank-you*" }\n  - wait: { url: { matches: "ty$" } }\n');
  expect(s.steps.map((x) => (x.kind === 'wait' ? x.value : null))).toEqual([{ url: { glob: '/thank-you*' } }, { url: { matches: 'ty$' } }]);
  expect(errorOf('start: /\nsteps:\n  - wait: { url: "/x", role: link }\n')).toContain('url only takes timeout');
  expect(errorOf('start: /\nsteps:\n  - wait: { url: 3 }\n')).toContain('wait.url: must be a path glob');
});

test('wait with a url takes a timeout', () => {
  const s = parseScenario('start: /\nsteps:\n  - wait: { url: "/x", timeout: 90s }\n  - wait: { url: "/y", timeout: 2m }\n');
  expect(s.steps.map((x) => (x.kind === 'wait' ? x.value : null))).toEqual([
    { url: { glob: '/x' }, timeout: 90_000 },
    { url: { glob: '/y' }, timeout: 120_000 },
  ]);
  expect(errorOf('start: /\nsteps:\n  - wait: { url: "/x", timeout: soon }\n')).toContain('wait.timeout: must be a duration');
  const locator = errorOf('start: /\nsteps:\n  - wait: { role: link, timeout: 2s }\n');
  expect(locator).toContain('wait.timeout');
  expect(locator).toContain('unknown key');
});

const DURATION_MESSAGE = 'must be a duration such as 4s, 500ms or 2m';

test.each([
  ['options.consentTimeout', 'options:\n  consentTimeout: BAD\nsteps:\n  - visit: /\n'],
  ['options.graceWindow', 'options:\n  graceWindow: BAD\nsteps:\n  - visit: /\n'],
  ['options.optionalTimeout', 'options:\n  optionalTimeout: BAD\nsteps:\n  - visit: /\n'],
  ['steps[0].handoff.settle', 'steps:\n  - handoff: { text: Pay, until: { url: "/ty" }, settle: BAD }\n'],
  ['steps[0].handoff.timeout', 'steps:\n  - handoff: { text: Pay, timeout: BAD }\n'],
  ['steps[0].wait.timeout', 'steps:\n  - wait: { url: "/x", timeout: BAD }\n'],
])('%s fails a bad duration with the one message', (key, body) => {
  const text = `start: /\n${body}`;
  const good = text.replace('BAD', '4s');
  expect(() => parseScenario(good)).not.toThrow();
  const message = errorOf(text);
  expect(message).toContain(DURATION_MESSAGE);
  expect(message).toContain(`${key}: ${DURATION_MESSAGE}`);
});

test('optionalTimeout keeps its range check', () => {
  expect(errorOf('start: /\noptions:\n  optionalTimeout: 50ms\nsteps:\n  - visit: /\n')).toContain('must be from 100ms to 30s');
});

test('isDataLayerName agrees with the constants for every case', () => {
  for (const name of ['dataLayer', 'myLayer', '_a', '$a', 'a'.repeat(64)]) expect(isDataLayerName(name)).toBe(true);
  for (const name of ['', '1a', 'a b', 'a-b', 'a'.repeat(65), ...NEVER_TRAPPED_NAMES, 3, null, undefined, {}]) expect(isDataLayerName(name)).toBe(false);
  for (const name of NEVER_TRAPPED_NAMES) expect(DATALAYER_NAME_PATTERN.test(name)).toBe(true);
});

test('options.dataLayerNames accepts exactly the names isDataLayerName accepts', () => {
  for (const name of ['myLayer', 'location', 'a b', '1a', '__proto__', 'Shopify']) {
    const text = `start: /\noptions:\n  dataLayerNames: ["${name}"]\nsteps:\n  - visit: /\n`;
    if (isDataLayerName(name)) expect(parseScenario(text).options.dataLayerNames).toEqual([name]);
    else expect(errorOf(text)).toContain('options.dataLayerNames');
  }
});

test('the tag status filter accepts exactly the GTM statuses', () => {
  for (const status of GTM_TAG_STATUSES) expect(() => parseScenario(`start: /\nexpect:\n  must:\n    - tag: { name: x, status: [${status}] }\n`)).not.toThrow();
  expect(errorOf('start: /\nexpect:\n  must:\n    - tag: { name: x, status: [nope] }\n')).toContain(`must be one of ${GTM_TAG_STATUSES.join(', ')}`);
});

test('options.network cannot be live in the type', () => {
  // @ts-expect-error live is not a scenario network
  const o: ScenarioOptions = { network: 'live' };
  expect(o.network).toBe('live');
});

test('a real German mobile number in identity.phone is warned about with a reason and the DE range', () => {
  const s = parseScenario('start: /\nidentity:\n  country: DE\n  phone: "+4915112345678"\n');
  expect(s.warnings).toHaveLength(1);
  expect(s.warnings[0]).toContain('not in a fictional range');
  expect(s.warnings[0]).toContain('mobile prefix is a real one');
  expect(s.warnings[0]).toContain('+49 30 23125000 to 23125999');
});

test('the warning follows the dial code of a + number over the declared country', () => {
  const s = parseScenario('start: /\nidentity:\n  country: GB\n  phone: "+4915112345678"\n');
  expect(s.warnings[0]).toContain('mobile prefix is a real one for DE');
  expect(s.warnings[0]).toContain('+49 30 23125000 to 23125999');
});

test('a national number is not guessed from its leading digits', () => {
  const s = parseScenario('start: /\nidentity:\n  phone: "(469) 555-1234"\n');
  expect(s.warnings[0]).toContain('for US');
});

test('a country with no format says no fictional range is known', () => {
  const s = parseScenario('start: /\nidentity:\n  country: DK\n  phone: "+4520123456"\n');
  expect(s.warnings[0]).toContain('no fictional range is known');
});

test('a + number with an unknown dial code is not given the declared or US range', () => {
  for (const country of ['GB', 'US']) {
    const w = parseScenario(`start: /\nidentity:\n  country: ${country}\n  phone: "+33612345678"\n`).warnings[0];
    expect(w).toContain('no fictional range is known');
    expect(w).not.toContain('555');
    expect(w).not.toContain('7700');
  }
});

test('BNetzA mobile drama numbers get no warning', () => {
  for (const phone of ['+491713920000', '+4917604069042']) {
    expect(parseScenario(`start: /\nidentity:\n  phone: "${phone}"\n`).warnings).toEqual([]);
  }
});

test('drama numbers for DE, GB and SE get no warning', () => {
  for (const phone of ['+493023125042', '+447700900123', '+46701740620']) {
    expect(parseScenario(`start: /\nidentity:\n  phone: "${phone}"\n`).warnings).toEqual([]);
  }
});

test('a fill literal phone gets the same warning, naming the range for the identity country', () => {
  const s = parseScenario('start: /\nidentity: { country: GB }\nsteps:\n  - fill: { "#phone": "+447911123456" }\n');
  expect(s.warnings[0]).toContain('+44 7700 900000 to 900999');
});

test('fill takes { value, optional: true } and records the optional selectors', () => {
  const s = parseScenario('start: /\nsteps:\n  - fill:\n      "#email": email\n      "#phone": { value: phone, optional: true }\n');
  expect(s.steps[0]).toMatchObject({ kind: 'fill', value: { '#email': 'email', '#phone': 'phone' }, optional: ['#phone'] });
  expect(errorOf('start: /\nsteps:\n  - fill: { "#phone": { value: phone } }\n')).toContain('{ value: <string>, optional: true }');
  expect(errorOf('start: /\nsteps:\n  - fill: { "#phone": { value: phone, optional: true, x: 1 } }\n')).toContain('optional: true }');
});

test('options.optionalTimeout is from 100ms to 30s', () => {
  expect(parseScenario('start: /\noptions: { optionalTimeout: 500ms }').options.optionalTimeout).toBe(500);
  expect(() => parseScenario('start: /\noptions: { optionalTimeout: 50ms }')).toThrow(/100ms to 30s/);
  expect(() => parseScenario('start: /\noptions: { optionalTimeout: 31s }')).toThrow(/100ms to 30s/);
});

test('a payment step takes a provider and one of its documented test cards', () => {
  const s = parseScenario('start: /\nsteps:\n  - payment: { provider: shopify-bogus, card: "1" }\n  - payment: { provider: shopify-test, card: "4242 4242 4242 4242" }\n  - payment: { provider: shopify-bogus, card: 2 }\n');
  expect(s.steps.map((x) => x.value)).toEqual([
    { provider: 'shopify-bogus', card: '1' },
    { provider: 'shopify-test', card: '4242424242424242' },
    { provider: 'shopify-bogus', card: '2' },
  ]);
});

test.each([
  ['{ provider: shopify-bogus, card: "4242424242424242" }', 'card: is not a documented test value of shopify-bogus'],
  ['{ provider: shopify-test, card: "1" }', 'card: is not a documented test value of shopify-test'],
  ['{ provider: stripe, card: "1" }', 'provider: must be one of shopify-bogus, shopify-test, fixture'],
  ['{ card: "1" }', 'provider: must be one of'],
  ['{ provider: shopify-bogus }', 'card: is not a documented test value'],
  ['{ provider: shopify-bogus, card: "1", cvc: "999" }', 'unknown key, expected provider or card'],
  ['shopify-bogus', 'must be a mapping with provider and card'],
])('a payment step %s is a scenario error', (body, message) => {
  expect(errorOf(`start: /\nsteps:\n  - payment: ${body}\n`)).toContain(message);
});

test('a payment error does not repeat the card value', () => {
  const text = errorOf('start: /\nsteps:\n  - payment: { provider: shopify-test, card: "4000 0000 0000 9995" }\n');
  expect(text).not.toMatch(/4000|9995/);
});

test('options.viewport is { width, height } from 200 to 4000', () => {
  expect(parseScenario('start: /\noptions: { viewport: { width: 390, height: 844 } }').options.viewport).toEqual({ width: 390, height: 844 });
  expect(parseScenario('start: /').options.viewport).toBeUndefined();
  for (const bad of ['mobile', '"390x844"', '{ width: 390 }', '{ width: 199, height: 844 }', '{ width: 390, height: 4001 }', '{ width: 390.5, height: 844 }', '{ width: "390", height: 844 }', '{ width: 390, height: 844, mobile: true }']) {
    expect(() => parseScenario(`start: /\noptions: { viewport: ${bad} }`), bad).toThrow(/options\.viewport/);
  }
});

test('platformHosts is a boolean', () => {
  expect(parseScenario('start: /\noptions: { platformHosts: false }').options.platformHosts).toBe(false);
  expect(() => parseScenario('start: /\noptions: { platformHosts: [a.com] }')).toThrow(/platformHosts/);
});

describe('sentBy', () => {
  const sentBy = (v: string) => parseScenario(`start: /\nexpect:\n  must:\n    - { vendor: ga4, sentBy: ${v} }\n`).expect.must[0]!.filter.sentBy;

  test('parses browser and server and defaults to both', () => {
    expect(sentBy('browser')).toBe('browser');
    expect(sentBy('server')).toBe('server');
    expect(parseScenario('start: /\nexpect:\n  must:\n    - { vendor: ga4 }\n').expect.must[0]!.filter.sentBy).toBeUndefined();
  });

  test('a bad value is a scenario error that names the rule', () => {
    expect(() => sentBy('both')).toThrow(/sentBy.*must be browser or server/s);
  });

  test('a cookie rule does not take it', () => {
    expect(() => parseScenario('start: /\nexpect:\n  must:\n    - { cookie: _a, sentBy: browser }\n')).toThrow(/sentBy/);
  });
});

describe('tag rules', () => {
  const parse = (rule: string, kind: 'must' | 'mustNot' = 'must') => parseScenario(`start: /\nsteps:\n  - visit: /\nexpect:\n  ${kind}:\n    - ${rule}\n`).expect[kind][0]!;

  test('an id or a name, with the optional fields', () => {
    expect(parse('{ tag: { id: 45 } }').tag).toEqual({ id: '45' });
    expect(parse('{ tag: { name: "GA4 - *", container: GTM-PWTEST1, event: purchase, status: [failure], side: web } }').tag).toEqual({
      name: 'GA4 - *',
      container: 'GTM-PWTEST1',
      event: 'purchase',
      status: ['failure'],
      side: 'web',
    });
    expect(parse('{ tag: { id: "45" }, count: 2 }').count).toEqual({ op: '=', n: 2 });
  });

  test('a status outside the four GTM values is refused and not echoed', () => {
    let message = '';
    try {
      parse('{ tag: { id: "1", status: [success, sucess] } }');
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('status');
    expect(message).toContain('success, failure, exception, timeout');
    expect(message).not.toContain('sucess');
    for (const status of ['success', 'failure', 'exception', 'timeout']) expect(parse(`{ tag: { id: "1", status: ${status} } }`, 'mustNot').tag?.status).toEqual([status]);
  });

  test('exactly one of id and name', () => {
    expect(() => parse('{ tag: {} }')).toThrow(/exactly one of id or name/);
    expect(() => parse('{ tag: { id: "1", name: "x" } }')).toThrow(/exactly one of id or name/);
  });

  test('bad selector values and unknown keys', () => {
    expect(() => parse('{ tag: { id: "1", side: both } }')).toThrow(/web or server/);
    expect(() => parse('{ tag: { id: "1", container: nope } }')).toThrow(/container ID/);
    expect(() => parse('{ tag: { id: "1", colour: red } }')).toThrow(/unknown key/);
    expect(() => parse('{ tag: GA4 }')).toThrow(/mapping/);
  });

  test('before and in say consent scopes are not built, and hit keys are refused', () => {
    expect(() => parse('{ tag: { id: "1" }, before: consent }')).toThrow(/consent scopes/);
    expect(() => parse('{ tag: { id: "1" }, in: epoch(denied) }')).toThrow(/consent scopes/);
    expect(() => parse('{ tag: { id: "1" }, vendor: ga4 }')).toThrow(/tag cannot be combined with vendor/);
  });

  test('after names a step label', () => {
    expect(() => parse('{ tag: { id: "1" }, after: nope }')).toThrow(/not a step label/);
  });

  test('count is only valid under must', () => {
    expect(() => parse('{ tag: { id: "1" }, count: 2 }', 'mustNot')).toThrow(/only valid under must/);
  });
});

describe('dataLayer rules', () => {
  const base = 'dataLayer: { event: purchase, has: [ecommerce.transaction_id], types: { ecommerce.value: number } }';

  function parse(rule: string, kind: 'must' | 'mustNot' = 'must') {
    return parseScenario(`start: /\nsteps:\n  - visit: /\n    label: go\nexpect:\n  ${kind}:\n    - ${rule}`);
  }

  // The invariant: a dataLayer rule parses exactly when its selector is plain and nothing but count, before, in, after and from sits beside it.
  test('the base rule parses alone and with each rule-level key it takes', () => {
    for (const extra of ['', ', count: ">=1"', ', before: consent', ', in: epoch(granted)', ', after: go', ', from: go']) {
      const rule = parse(`{ ${base}${extra} }`).expect.must[0]!;
      expect(rule.dataLayer).toEqual({ event: 'purchase', has: ['ecommerce.transaction_id'], types: { 'ecommerce.value': 'number' } });
    }
  });

  test('kind and frame are read, and mustNot takes has without types', () => {
    expect(parse('{ dataLayer: { event: purchase, kind: gtag, frame: embedded } }').expect.must[0]!.dataLayer).toMatchObject({ kind: 'gtag', frame: 'embedded' });
    expect(parse('{ dataLayer: { event: purchase, has: ["**.item_id"] }, before: consent }', 'mustNot').expect.mustNot[0]!.dataLayer?.has).toEqual(['**.item_id']);
    expect(parse('{ dataLayer: { event: "consent update" } }').expect.must[0]!.dataLayer?.event).toBe('consent update');
  });

  test('paths with [*] parse as the --json shapes print them', () => {
    const rule = parse('{ dataLayer: { event: purchase, has: ["ecommerce.items[*].item_id", "ecommerce.items[*].price"], types: { "ecommerce.items[*].price": number } } }').expect.must[0]!;
    expect(rule.dataLayer?.has).toEqual(['ecommerce.items[*].item_id', 'ecommerce.items[*].price']);
  });

  test('paths with a * glob parse in has and types', () => {
    const rule = parse('{ dataLayer: { event: purchase, has: ["ecommerce.*", "ecommerce.items[*].item_*", "**.item_*"], types: { "ecommerce.items[*].pri*": number } } }').expect.must[0]!;
    expect(rule.dataLayer?.has).toEqual(['ecommerce.*', 'ecommerce.items[*].item_*', '**.item_*']);
    expect(rule.dataLayer?.types).toEqual({ 'ecommerce.items[*].pri*': 'number' });
  });

  const bad: [string, string, RegExp[]][] = [
    ['a numbered index', `dataLayer: { event: purchase, has: ["ecommerce.items[3].item_id"] }`, [/dataLayer\.has/, /\[\*\]/]],
    ['a numbered index in types', `dataLayer: { event: purchase, types: { "ecommerce.items[0].price": number } }`, [/dataLayer\.types/, /\[\*\]/]],
    ['a type outside the six', `dataLayer: { event: purchase, types: { ecommerce.value: int } }`, [/dataLayer\.types/]],
    ['an unknown sub-key', `dataLayer: { event: purchase, colour: red }`, [/colour/]],
    ['no event', `dataLayer: { has: [a] }`, [/dataLayer: needs event/]],
    ['(other) as the event', `dataLayer: { event: "(other)" }`, [/dataLayer\.event/]],
    ['a kind that does not exist', `dataLayer: { event: purchase, kind: array }`, [/dataLayer\.kind/]],
    ['a frame that does not exist', `dataLayer: { event: purchase, frame: top }`, [/dataLayer\.frame/]],
    ['an empty has', `dataLayer: { event: purchase, has: [] }`, [/dataLayer\.has/]],
    ['vendor', `${base}, vendor: ga4`, [/vendor/]],
    ['a rule-level event', `${base}, event: purchase`, [/event/]],
    ['a consent filter', `${base}, consent.analytics: granted`, [/consent\.analytics/]],
    ['body.has', `${base}, body.has: [x]`, [/body\.has/]],
    ['a cookie', `${base}, cookie: _ga`, [/cookie/]],
  ];
  test.each(bad)('%s is a scenario error that names the key', (_name, rule, patterns) => {
    const message = errorOf(`start: /\nexpect:\n  must:\n    - { ${rule} }`);
    for (const pattern of patterns) expect(message).toMatch(pattern);
  });

  test('A160 a types value may be a list that includes absent, and a single type stays a string', () => {
    const rule = parse('{ dataLayer: { event: purchase, types: { a.b: [string, absent], a.c: number } } }').expect.must[0]!;
    expect(rule.dataLayer?.types).toEqual({ 'a.b': ['string', 'absent'], 'a.c': 'number' });
  });

  test.each(['absent', '[int]', '[]', '[string, 3]'])('A160 types value %s is refused', (value) => {
    expect(errorOf(`start: /\nexpect:\n  must:\n    - { dataLayer: { event: purchase, types: { a.b: ${value} } } }`)).toMatch(/dataLayer\.types\.a\.b/);
  });

  test('types is only valid under must', () => {
    expect(() => parse(`{ ${base} }`, 'mustNot')).toThrow(/dataLayer\.types: is only valid under must/);
  });

  describe('classes', () => {
    const withClasses = (classes: string) => `{ dataLayer: { event: purchase, classes: ${classes} } }`;
    const classesError = (classes: string) => errorOf(`start: /\nexpect:\n  must:\n    - ${withClasses(classes)}`);

    test('a class and a list of classes are read as lists', () => {
      const rule = parse(withClasses('{ "ecommerce.items[*].item_id": gid variant, ecommerce.currency: [currency code, empty] }')).expect.must[0]!;
      expect(rule.dataLayer?.classes).toEqual({ 'ecommerce.items[*].item_id': ['gid variant'], 'ecommerce.currency': ['currency code', 'empty'] });
    });

    test('A160 absent may be listed in a classes list', () => {
      const rule = parse(withClasses('{ "ecommerce.items[*].item_id": [numeric, absent] }')).expect.must[0]!;
      expect(rule.dataLayer?.classes).toEqual({ 'ecommerce.items[*].item_id': ['numeric', 'absent'] });
    });

    test('A160 absent outside a list is refused in classes', () => {
      expect(classesError('{ ecommerce.currency: absent }')).toMatch(/dataLayer\.classes\.ecommerce\.currency/);
    });

    test('classes is only valid under must', () => {
      expect(() => parse(withClasses('{ ecommerce.currency: text }'), 'mustNot')).toThrow(/dataLayer\.classes: is only valid under must/);
    });

    const CLASSES_C150 = ['empty', 'gid variant', 'gid product', 'gid other', 'uuid', 'hash', 'email', 'url', 'date', 'currency code', 'numeric', 'phone', 'text'];

    test('the registry holds the thirteen classes of the plan', () => {
      expect([...VALUE_CLASSES]).toEqual(CLASSES_C150);
    });

    const advertised = (message: string) => message.slice(message.lastIndexOf(', from ') + ', from '.length).split(', ');
    const MUST_BE = /dataLayer\.classes\.ecommerce\.currency: must be one value class or a non-empty list of them, from /;
    const MUST_MAP = /dataLayer\.classes: must be a mapping of 1 to 50 key paths to a value class/;

    test.each([
      ['an unknown class', '{ ecommerce.currency: money }', '{ ecommerce.currency: text }', MUST_BE],
      ['an empty list', '{ ecommerce.currency: [] }', '{ ecommerce.currency: [text] }', MUST_BE],
      ['a list holding a non-class', '{ ecommerce.currency: [text, 3] }', '{ ecommerce.currency: [text, empty] }', MUST_BE],
      ['a number', '{ ecommerce.currency: 3 }', '{ ecommerce.currency: text }', MUST_BE],
    ])('%s exits 2 and the message lists exactly the 13 classes', (_name, bad, control, pattern) => {
      expect(() => parse(withClasses(control))).not.toThrow();
      const message = classesError(bad);
      expect(message).toMatch(pattern);
      expect(advertised(message)).toEqual(CLASSES_C150);
      expect(message).not.toContain('money');
    });

    test.each([
      ['a value that is not a map', '[text]', '{ ecommerce.currency: text }', MUST_MAP],
      ['an empty map', '{}', '{ ecommerce.currency: text }', MUST_MAP],
      ['a numbered index', '{ "ecommerce.items[0].item_id": text }', '{ "ecommerce.items[*].item_id": text }', /dataLayer\.classes: has a numbered index, write \[\*\] for any item/],
    ])('%s exits 2 with its own message', (_name, bad, control, pattern) => {
      expect(() => parse(withClasses(control))).not.toThrow();
      expect(classesError(bad)).toMatch(pattern);
    });
  });

  test('a value in the file is never in the message', () => {
    const email = 'fake.person@example.test';
    const text = `start: /\nexpect:\n  must:\n    - { dataLayer: { event: "${email}" } }`;
    expect(text).toContain(email);
    const message = errorOf(text);
    expect(message).toContain('dataLayer.event');
    expect(message).not.toContain(email);
    for (const field of [`has: ["${email}"]`, `types: { "${email}": number }`, `classes: { "${email}": text }`]) {
      const other = `start: /\nexpect:\n  must:\n    - { dataLayer: { event: purchase, ${field} } }`;
      expect(other).toContain(email);
      expect(errorOf(other)).not.toContain(email);
    }
  });
});

describe('identifierRouteAllow', () => {
  test('a host list is kept', () => {
    const list = ['www.googleadservices.com', '*.cmp.example'];
    const s = parseScenario(`start: /\noptions:\n  identifierRouteAllow: ${JSON.stringify(list)}\n`);
    expect(s.options.identifierRouteAllow).toEqual(list);
  });
  test.each(['5', '[""]', '["http://x"]'])('%s is a scenario error', (value) => {
    expect(errorOf(`start: /\noptions:\n  identifierRouteAllow: ${value}\n`)).toMatch(/identifierRouteAllow: must be a list of hosts, each a host such as/);
  });
});

const WITHDRAW_WAIT_MESSAGE = 'line 3: options.withdrawWait: must be <n>ms, <n>s or <n>m, from 0s to 60s';

describe('options.withdrawWait needs a unit', () => {
  const text = (v: string) => `start: /\noptions:\n  withdrawWait: ${v}\n`;
  const issuesOf = (v: string) => {
    try {
      parseScenario(text(v));
    } catch (e) {
      return (e as ScenarioError).issues;
    }
    throw new Error('no error');
  };
  test.each(['3', '"3"', '0'])('%s has no unit and is refused', (v) => {
    expect(text(v)).toContain(`withdrawWait: ${v}\n`);
    expect(issuesOf(v)).toEqual([WITHDRAW_WAIT_MESSAGE]);
  });
  test.each(['61s', '60001ms', '2m', 'abc', '-1s', '3 s'])('%s gives one issue with the same message', (v) => {
    expect(text(v)).toContain(`withdrawWait: ${v}\n`);
    expect(issuesOf(v)).toEqual([WITHDRAW_WAIT_MESSAGE]);
  });
  test.each([['3s', 3000], ['0s', 0], ['60s', 60000], ['500ms', 500], ['60000ms', 60000], ['1m', 60000]] as const)('%s gives %d', (v, ms) => {
    expect(parseScenario(text(v)).options).toEqual({ withdrawWait: ms });
  });
  test('other duration options still read a bare number as milliseconds', () => {
    expect(parseScenario('start: /\noptions:\n  consentTimeout: 3000\n  graceWindow: 500\n  optionalTimeout: 200\n').options).toEqual({ consentTimeout: 3000, graceWindow: 500, optionalTimeout: 200 });
    expect(parseScenario('start: /\nsteps:\n  - wait: 500\n').steps.map((s) => [s.kind, s.value])).toEqual([['wait', 500]]);
  });
});

describe('options.serverHosts with a path prefix', () => {
  const yaml = (host: string) => `start: /\noptions: { serverHosts: [${host}] }\n`;

  test('parses an entry with a prefix as written', () => {
    expect(parseScenario(yaml('shop.example/path')).options.serverHosts).toEqual(['shop.example/path']);
  });

  test('refuses a malformed prefix on serverHosts', () => {
    expect(() => parseScenario(yaml('shop.example/a'))).not.toThrow();
    expect(() => parseScenario(yaml('shop.example/'))).toThrow(/options\.serverHosts/);
  });

  test('refuses a vendor host even with a prefix', () => {
    expect(errorOf(yaml('www.google-analytics.com/path'))).toContain('is a vendor host or a wildcard on a public suffix');
  });
});

test('wait takes a hit with vendor, event and host as lists, and a timeout', () => {
  const s = parseScenario('start: /\nsteps:\n  - wait: { hit: { vendor: ga4, event: [page_view, scroll], host: shop.example }, timeout: 90s }\n  - wait: { hit: { vendor: [ga4, meta] } }\n');
  expect(s.steps.map((x) => (x.kind === 'wait' ? x.value : null))).toEqual([
    { hit: { vendor: ['ga4'], event: ['page_view', 'scroll'], host: ['shop.example'] }, timeout: 90_000 },
    { hit: { vendor: ['ga4', 'meta'] } },
  ]);
});

test('wait with a hit names the key it refuses', () => {
  const wait = (body: string) => errorOf(`start: /\nsteps:\n  - wait: ${body}\n`);
  expect(parseScenario('start: /\nsteps:\n  - wait: { hit: { vendor: ga4 } }\n').steps).toHaveLength(1);
  expect(wait('{ hit: {} }')).toContain('wait.hit: needs vendor');
  expect(wait('{ hit: { vendor: ga4, url: /x } }')).toContain('wait.hit.url: unknown key');
  expect(wait('{ hit: { event: page_view } }')).toContain('wait.hit: needs vendor');
  expect(wait('{ hit: { vendor: nope } }')).toContain('wait.hit.vendor: unknown vendor "nope"');
  expect(wait('{ hit: { vendor: ga4 }, url: /x }')).toContain('wait.url: hit only takes timeout');
  expect(wait('{ hit: { vendor: ga4 }, timeout: 99ms }')).toContain('wait.timeout: must be at least 100ms');
  expect(wait('{ hit: { vendor: ga4 }, timeout: soon }')).toContain('wait.timeout: must be a duration');
  expect(wait('{ hit: ga4 }')).toContain('wait.hit: must be a mapping');
  expect(parseScenario('start: /\nsteps:\n  - wait: { hit: { vendor: ga4 }, timeout: 100ms }\n').steps).toHaveLength(1);
});

describe('options.exceptions', () => {
  const today = new Date('2026-12-22T10:00:00Z');
  const entry = (rest: string) => `start: /\noptions:\n  exceptions:\n    - { ${rest} }\n`;
  const good = 'check: possibleRealData, host: shop.example.com, reason: echoed landing URL, until: 2027-01-31';
  const messageOf = (text: string) => {
    try {
      parseScenario(text, [], { today });
    } catch (e) {
      return (e as Error).message;
    }
    throw new Error('expected a ScenarioError');
  };

  test('parses an entry and records its source', () => {
    expect(parseScenario(entry(`${good}, path: /api/*`), [], { today }).options.exceptions).toEqual([
      { check: 'possibleRealData', host: 'shop.example.com', path: '/api/*', reason: 'echoed landing URL', until: '2027-01-31', source: 'scenario' },
    ]);
  });

  test('a date 366 days ahead is allowed and 367 is not (X150-4)', () => {
    expect(parseScenario(entry(good.replace('2027-01-31', '2027-12-23')), [], { today }).options.exceptions).toHaveLength(1);
    expect(messageOf(entry(good.replace('2027-01-31', '2027-12-24')))).toContain('options.exceptions[0].until: must be at most 366 days after the run date');
  });

  test.each([
    ['reason', 'check: possibleRealData, host: shop.example.com, until: 2027-01-31', 'options.exceptions[0].reason: required'],
    ['until', 'check: possibleRealData, host: shop.example.com, reason: echoed', 'options.exceptions[0].until: required'],
    ['until date', `${good.replace('2027-01-31', '2027-02-30')}`, 'options.exceptions[0].until: must be a calendar date'],
    ['check', good.replace('possibleRealData', 'unknownDestination'), 'options.exceptions[0].check: required, must be possibleRealData'],
    ['host', good.replace('shop.example.com', 'not a host'), 'options.exceptions[0].host: required, must be a host'],
    ['path', `${good}, path: api`, 'options.exceptions[0].path: must be a path glob'],
    ['key', `${good}, off: true`, 'options.exceptions[0].off: unknown key'],
  ])('refuses a bad %s and names the key', (_name, rest, expected) => {
    expect(messageOf(entry(rest))).toContain(expected);
  });

  test('refuses an empty list', () => {
    expect(messageOf('start: /\noptions:\n  exceptions: []\n')).toContain('options.exceptions: must be a list');
  });
});

test('mutatePushes takes event, rename, drop and set', () => {
  const s = parseScenario(
    "start: /\nsteps:\n  - mutatePushes: { event: purchase, rename: { 'ecommerce.items[*].item_id': id }, drop: [ecommerce.currency], set: { 'ecommerce.items[*].price': 0, flag: true } }\n",
  );
  expect(s.steps[0]).toMatchObject({
    kind: 'mutatePushes',
    value: { event: 'purchase', rename: { 'ecommerce.items[*].item_id': 'id' }, drop: ['ecommerce.currency'], set: { 'ecommerce.items[*].price': 0, flag: true } },
  });
});

test('mutatePushes names what it refuses', () => {
  const step = (body: string) => errorOf(`start: /\nsteps:\n  - mutatePushes: ${body}\n`);
  expect(step('{ event: purchase }')).toContain('needs at least one of rename, drop or set');
  expect(step('{ drop: [a], other: 1 }')).toContain('mutatePushes.other: unknown key');
  expect(step('{ drop: ["a..b"] }')).toContain('is not a path');
  expect(step('{ set: { "a.items[*]": 1 } }')).toContain('ends in [*]');
  expect(step('{ set: { "a.__proto__.b": 1 } }')).toContain('has a key that cannot be used');
  expect(step('{ rename: { a: "b.c" } }')).toContain('must be a key name');
  expect(step('{ set: { a: [1] } }')).toContain('must be a string, a finite number, true, false or null');
  expect(step('{ set: { a: .inf } }')).toContain('must be a string, a finite number');
  expect(step('{ set: { a: .nan } }')).toContain('must be a string, a finite number');
  expect(step('{ event: 3, drop: [a] }')).toContain('mutatePushes.event: must be a non-empty event name');
});

test('mutatePushes messages keep the line and never print a key or path that reads like a value', () => {
  const secret = 'jane.doe@example.com';
  const text = `start: /\nsteps:\n  - mutatePushes:\n      drop: [${secret}]\n      rename: { ${secret}: ok }\n      set: { ${secret}: 1 }\n      "${secret}": 1\n`;
  const message = errorOf(text);
  expect(message).not.toContain(secret);
  expect(message).not.toContain('jane');
  expect(message).toContain('line 4: steps[0].mutatePushes.drop[0]: is not a path');
  expect(message).toContain('line 5: steps[0].mutatePushes.rename.(other): is not a path');
  expect(message).toContain('line 6: steps[0].mutatePushes.set.(other): is not a path');
  expect(message).toContain('line 7: steps[0].mutatePushes.(other): unknown key');
});

test('readOnlyAllow takes 1 to 20 path globs on the site origin', () => {
  const s = parseScenario('start: /\noptions: { readOnlyAllow: ["/cart/add.js", "/api/cart/*"] }');
  expect(s.options?.readOnlyAllow).toEqual(['/cart/add.js', '/api/cart/*']);
  const many = Array.from({ length: 21 }, (_, i) => `"/p${i}"`).join(',');
  for (const bad of ['[]', '"/cart"', '["forms.example.com/x"]', '["https://a.com/x"]', '["/x?y=1"]', '["/x#y"]', '["/cart", 3]', `[${many}]`]) {
    expect(() => parseScenario(`start: /\noptions: { readOnlyAllow: ${bad} }`), bad).toThrow(/readOnlyAllow/);
  }
});
