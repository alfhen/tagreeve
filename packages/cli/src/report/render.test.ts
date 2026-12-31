import { newId, RunWriter, type TagreeveRecord, type Result, type RunRecords } from '@tagreeve/core';
import { createHash } from 'node:crypto';
import { link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { parseCli } from '../args.ts';
import { main } from '../main.ts';
import { buildReportModel } from './model.ts';
import { CSP, escapeHtml, flags, renderReport } from './render.ts';

const EMAIL = 'pw-fixture@example.com';
const HASH = createHash('sha256').update(EMAIL).digest('hex');
const PHONE = '+46701740620';
const COOKIE = 'pwfake-cookie-value-0001';
const AUTH = '[redacted]';

const runId = newId('run');
const consent = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied', raw: { gcs: 'G100', secret: COOKIE } } as const;
const DENIED = { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied' } as const;

function records(extra: Partial<RunRecords> = {}): RunRecords {
  const request = {
    type: 'request' as const,
    id: newId('request'),
    runId,
    stepId: null,
    t: 1500,
    method: 'POST',
    url: `https://collect.example.com/g/collect?em=${HASH}&gtmAuth=${AUTH}`,
    resourceType: 'fetch',
    frameUrl: null,
    initiator: null,
    headers: { cookie: `_pwid=${COOKIE}` },
    postData: JSON.stringify({ email: EMAIL, hash: HASH, phone: PHONE }),
    outcome: 'stubbed' as const,
  };
  const hit = {
    type: 'hit' as const,
    id: newId('hit'),
    runId,
    stepId: null,
    requestId: request.id,
    t: 1500,
    vendor: 'sgtm',
    event: '<script>alert(1)</script>',
    consent: { ...consent },
    ids: { hashes: { em: { present: true, matchesIdentity: true } } },
    page: `https://shop.example.com/?email=${EMAIL}`,
    transport: 'fetch',
    params: { em: HASH, cookie: COOKIE },
    fields: ['event_name', `user_data.${HASH}`, PHONE.replace('+', '') + '.x', EMAIL],
    fieldsComplete: true,
    idFields: ['external_id', `user_data.${HASH}`],
  };
  return {
    run: {
      type: 'run',
      id: runId,
      recordSchemaVersion: 2,
      scenario: '<img src=x onerror=alert(1)>.yml',
      site: `https://shop.example.com/products/${EMAIL}?q=${HASH}`,
      startedAt: 1_800_000_000_000,
      pingwrightVersion: '0.3.0',
      browser: { name: 'chromium', version: '156' },
      networkMode: 'stub',
      gtmOverride: { container: 'GTM-PWTEST1', gtmPreview: 'env-1', gtmAuth: '[redacted]', expectedTags: [], applied: [] },
      containerVersions: {},
      identity: null,
    },
    steps: [{ type: 'step', id: newId('step'), runId, index: 0, label: '<script>step()</script>', startedAt: 0, endedAt: 1, error: `failed for ${EMAIL}` }],
    requests: [request],
    responses: [],
    hits: [hit],
    dataLayerEvents: [{ type: 'dataLayerEvent', id: newId('dataLayerEvent'), runId, stepId: null, t: 1, event: 'purchase', gtmUniqueEventId: 1, args: [{ email: EMAIL }], isConsentCommand: false }],
    tagReports: [],
    consentEpochs: [
      { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 0, endT: 1000, source: 'test', label: 'undecided', state: { ...DENIED, analytics: 'unknown', ads: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown' } },
      { type: 'consentEpoch', id: newId('consentEpoch'), runId, startT: 1000, endT: null, source: 'test', label: 'denied', state: { ...DENIED } },
    ],
    checkpoints: [{ type: 'checkpoint', id: newId('checkpoint'), runId, stepId: null, label: 'c', consentState: null, cookies: [{ name: `_pwid_${COOKIE}`, domain: 'example.com', expires: null, firstParty: true }] }],
    results: [
      {
        type: 'result',
        id: newId('result'),
        runId,
        expectation: `mustNot: ${JSON.stringify({ vendor: 'sgtm', event: '<script>alert(1)</script>', params: { em: HASH, mail: EMAIL }, ids: { 'hashes.em': HASH }, page: EMAIL, 'in': 'epoch(denied)', after: '<script>step()</script>' })}`,
        pass: false,
        evidence: [],
        message: `found ${EMAIL} ${HASH} ${COOKIE} ${AUTH}`,
      },
    ],
    flags: [{ type: 'flag', id: newId('flag'), runId, kind: 'possibleRealData', recordIds: [request.id], detail: `${EMAIL} ${HASH}` }],
    collectorReports: [],
    invalidReports: [],
    ...extra,
  };
}

function leaked(html: string): string[] {
  return [EMAIL, HASH, PHONE, PHONE.replace('+', ''), COOKIE, AUTH, 'secret'].filter((value) => html.includes(value));
}

test('the page holds no value from the records', () => {
  const html = renderReport(buildReportModel(records()));
  expect(leaked(html)).toEqual([]);
  expect(html).toContain('user_data.(other)');
  expect(html).toContain('event_name');
});

test('a scenario rule shows key names, never params, ids or page values', () => {
  const html = renderReport(buildReportModel(records()));
  expect(html).toContain('params.em');
  expect(html).toContain('params.mail');
  expect(html).toContain('ids.hashes.em');
});

test('strings from the records are escaped', () => {
  const html = renderReport(buildReportModel(records()));
  expect(html).not.toContain('<script');
  expect(html).not.toContain('<img');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;.yml');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).toContain('&lt;script&gt;step()&lt;/script&gt;');
  expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
});

test('a crafted severity cannot inject markup', () => {
  const crafted = '<meta http-equiv="refresh" content="0;url=https://attacker.example/">';
  const results = [
    { type: 'result', id: newId('result'), runId, expectation: 'builtin: x', pass: false, evidence: [], severity: crafted },
  ] as unknown as Result[];
  const html = renderReport(buildReportModel(records({ results })));
  expect(html).not.toContain('attacker.example');
  expect(html).not.toMatch(/<meta http-equiv="refresh"/i);
  expect(html).toContain('on failure: fail');
});

test('a failed result shows on failure, a passing result shows no severity', () => {
  const html = renderReport(buildReportModel(records()));
  expect(html).toMatch(/<code>mustNot: [^<]*<\/code><span class="severity">on failure: fail<\/span>/);
  expect(html).not.toContain('severity: ');
  const passing = [{ type: 'result', id: newId('result'), runId, expectation: 'builtin: x', pass: true, evidence: [], severity: 'fail' }] as Result[];
  expect(renderReport(buildReportModel(records({ results: passing })))).not.toContain('class="severity"');
});

test('the page makes no request and runs no script', () => {
  const html = renderReport(buildReportModel(records()));
  expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`);
  expect(CSP).toBe("default-src 'none'; style-src 'unsafe-inline'");
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toMatch(/<link/i);
  expect(html).not.toMatch(/<img/i);
  expect(html).not.toContain('@import');
  expect(html).not.toContain('url(');
  const tags = (html.match(/<[^>]*>/g) ?? []).join('\n');
  expect(tags).not.toMatch(/\b(?:src|href|action|poster|data)=/i);
  expect(tags).not.toMatch(/https?:/i);
  expect(tags).not.toMatch(/\son\w+=/i);
});

test('the unchecked legend names the unknown-signal case', () => {
  const html = renderReport(buildReportModel(records()));
  expect(html).toMatch(/<strong>unchecked<\/strong> [^<]*identifier names whose consent signal is unknown/);
});

test('the sgtm row has a leak mark and the header keeps the host only', () => {
  const html = renderReport(buildReportModel(records()));
  const row = /<tr><th scope="row">server container \(sgtm\)<\/th>.*?<\/tr>/.exec(html)![0];
  expect(row).toContain('class="m-leak"');
  expect(html).toContain('shop.example.com');
  expect(html).not.toContain('/products/');
});

test('the header shows the viewport only when the run asked for one', () => {
  const base = records();
  expect(renderReport(buildReportModel(base))).not.toContain('Viewport');
  const html = renderReport(buildReportModel({ ...base, run: { ...base.run, viewport: { width: 390, height: 844 } } }));
  expect(html).toContain('Viewport</dt><dd>390x844</dd>');
});

// G160-1
test('the header shows the region with its locale and time zone only when the run set one', () => {
  const base = records();
  expect(renderReport(buildReportModel(base))).not.toContain('Region');
  const html = renderReport(buildReportModel({ ...base, run: { ...base.run, region: { name: 'eu', locale: 'de-DE', timezone: 'Europe/Berlin' } } }));
  expect(html).toContain('Region</dt><dd>eu (de-DE, Europe/Berlin)</dd>');
});

test('a stub-mode cookie pass shows the caveat, a cannot-evaluate result is not a plain FAIL', () => {
  const results: Result[] = [
    { type: 'result', id: newId('result'), runId, expectation: 'mustNot: {"cookie":"_pwid"}', pass: true, evidence: [], note: 'stubNoCookies' },
    { type: 'result', id: newId('result'), runId, expectation: 'builtin: deniedIdentifiers', pass: false, evidence: [], severity: 'warn', note: 'fieldsNotRecorded' },
  ];
  const html = renderReport(buildReportModel(records({ results })));
  expect(html).toContain('stub mode: stubbed endpoints set no cookies, so this pass says nothing about server cookies');
  expect(html).toContain('builtin: deniedIdentifiers');
  expect(html).toContain('CANNOT EVALUATE');
  expect(html).toContain('cannot evaluate: field names not recorded');
  expect(html).not.toMatch(/class="s-fail"/);
});

test('a version 1 record says fields were not recorded', () => {
  const base = records();
  const html = renderReport(buildReportModel({ ...base, run: { ...base.run, recordSchemaVersion: 1 } }));
  expect(html).toContain('not recorded (record schema version 1)');
});

test('a skipped optional field is listed with its step and escaped', () => {
  const base = records();
  const steps = [{ type: 'step' as const, id: newId('step'), runId, label: 'fill-1', skippedFields: ['#phone', '<b>x</b>'] }];
  const html = renderReport(buildReportModel({ ...base, steps } as RunRecords));
  expect(html).toContain('fill-1: SKIPPED FIELD <code>#phone</code> (not present)');
  expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
  expect(html).not.toContain('<b>x</b>');
  expect(renderReport(buildReportModel(base))).not.toContain('SKIPPED FIELD');
});

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pw-report-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { stdout: (t: string) => void out.push(t), stderr: (t: string) => void err.push(t) } };
};

test('report writes the file from a JSONL record', async () => {
  const data = records();
  const writer = await RunWriter.create(dir, data.run);
  const { run, truncatedAtLine, ...rest } = data;
  void truncatedAtLine;
  for (const record of Object.values(rest).flat() as TagreeveRecord[]) await writer.append(record);
  await writer.close();
  const out = join(dir, 'nested', 'report.html');
  const capture = io();
  expect(await main(['report', writer.path, '--html', out], capture.io)).toBe(0);
  const html = await readFile(out, 'utf8');
  expect(html).toContain('class="m-leak"');
  expect(leaked(html)).toEqual([]);
  expect(run.id).toBe(runId);
});

test('a missing file, a directory and a file that is not a run record exit 2', async () => {
  const bad = join(dir, 'bad.jsonl');
  await writeFile(bad, '{"type":"hit"}\n');
  for (const input of [join(dir, 'nope.jsonl'), dir, bad]) {
    const capture = io();
    expect(await main(['report', input, '--html', join(dir, 'x.html')], capture.io)).toBe(2);
    expect(capture.err.join('')).not.toBe('');
  }
});

test('report refuses to overwrite its own input', async () => {
  const data = records();
  const writer = await RunWriter.create(dir, { ...data.run, id: newId('run') });
  await writer.close();
  const before = await readFile(writer.path, 'utf8');
  const capture = io();
  expect(await main(['report', writer.path, '--html', join(dir, '.', basename(writer.path))], capture.io)).toBe(2);
  expect(await readFile(writer.path, 'utf8')).toBe(before);
});

test('report refuses --html that is a hard link or symlink to the input', async () => {
  const writer = await RunWriter.create(dir, { ...records().run, id: newId('run') });
  await writer.close();
  const before = await readFile(writer.path, 'utf8');
  const hard = join(dir, 'hard-link.html');
  const soft = join(dir, 'soft-link.html');
  await link(writer.path, hard);
  await symlink(writer.path, soft);
  for (const target of [hard, soft]) expect(await main(['report', writer.path, '--html', target], io().io)).toBe(2);
  expect(await readFile(writer.path, 'utf8')).toBe(before);
});

test('report needs --html and one file', () => {
  expect(parseCli(['report', 'a.jsonl', '--html', 'out.html'])).toEqual({ command: 'report', input: 'a.jsonl', html: 'out.html' });
  expect(() => parseCli(['report', 'a.jsonl'])).toThrow('--html');
  expect(() => parseCli(['report', '--html', 'o.html'])).toThrow('one JSONL file');
});

test('platformHost flags render in a closed details element with counts per host', () => {
  const model = buildReportModel(records());
  model.flags = [{ kind: 'platformHost', count: 3, hosts: ['cdn.shopify.com'], hostCounts: [{ host: 'cdn.shopify.com', count: 3 }] }];
  const html = flags(model);
  expect(html).toContain('<details><summary>1 host</summary><ul><li>cdn.shopify.com: 3</li></ul></details>');
  expect(html).not.toContain('<details open');
});

test('platformHost report cell holds host names and counts, not request values', () => {
  const values = [EMAIL, HASH, encodeURIComponent(EMAIL), COOKIE];
  const url = `https://cdn.shopify.com/a/${HASH}?e=${EMAIL}&u=${values[2]}&c=${COOKIE}`;
  for (const v of values) expect(url).toContain(v);
  const base = records();
  const request = { ...base.requests[0]!, url, headers: {}, postData: null, resourceType: 'image' };
  const flag = { type: 'flag' as const, id: newId('flag'), runId, kind: 'platformHost', recordIds: [request.id], detail: `GET ${url}` };
  const model = buildReportModel({ ...base, requests: [request], hits: [], flags: [flag] });
  const cell = flags(model);
  expect(cell).toContain('cdn.shopify.com: 1');
  for (const v of values) expect(cell).not.toContain(v);
});

function undecodedModel(urls: string[], details: string[], kind = 'undecodedPayload') {
  const base = records();
  const requests = urls.map((url) => ({ ...base.requests[0]!, id: newId('request'), url, method: 'GET', headers: {}, postData: null, resourceType: 'image', outcome: 'passed' as const }));
  const flags = details.map((detail, i) => ({ type: 'flag' as const, id: newId('flag'), runId, kind, recordIds: [requests[Math.min(i, requests.length - 1)]!.id], detail }));
  return buildReportModel({ ...base, requests, hits: [], flags });
}

test('undecodedPayload flags list each detail in a closed details element', () => {
  const details = [
    'shop.example/pwpath/t: 1 request(s) with an encoded payload in "d"',
    'shop.example/pwother/u: 1 request(s) with an encoded payload in "k"',
  ];
  const html = flags(undecodedModel(['https://shop.example/pwpath/t?d=x', 'https://shop.example/pwother/u?k=x'], details));
  expect(html.match(/<td>undecodedPayload<\/td>/g)).toHaveLength(1);
  expect(html).toContain('<td>undecodedPayload</td><td>2</td>');
  expect(html.match(/<details>/g)).toHaveLength(1);
  expect(html).not.toContain('<details open');
  const items = [...html.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);
  expect(items).toEqual(details.map(escapeHtml));
  expect(items[0]).toContain('&quot;d&quot;');
});

test('undecodedPayload details are escaped, keep the masked path and lose URL query values', () => {
  const raws = [
    'shop.example/pwpath/t: 1 request(s) with an encoded payload in "<script>alert(1)</script>"',
    'shop.example/pwpath/(other)/t: 2 request(s) with an encoded payload in "(other)" matched no decoder, so stub mode did not stub them.',
    'shop.example/pwpath/t: 1 request(s) with an encoded payload in "d", see https://shop.example/pwpath/t?d=pw-fake-value-0001',
  ];
  expect(raws[0]).toContain('<script>');
  expect(raws[1]).toContain('(other)/t');
  expect(raws[2]).toContain('pw-fake-value-0001');
  const html = flags(undecodedModel(['https://shop.example/pwpath/t?d=x'], raws));
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).not.toContain('<script');
  expect(html).toContain('shop.example/pwpath/(other)/t');
  expect(html).toContain('https://shop.example/pwpath/t?d');
  expect(html).not.toContain('pw-fake-value-0001');
});

test('other flag kinds keep their rows', () => {
  const html = flags(undecodedModel(['https://tracker.example.com/a'], ['x', 'y'], 'unknownDestination'));
  expect(html).toContain('<tr><td>unknownDestination</td><td>2</td><td>tracker.example.com</td></tr>');
  const detail = 'shop.example/pwpath/t: 1 request(s) with an encoded payload in "d"';
  expect(flags(undecodedModel(['https://shop.example/pwpath/t?d=x'], [detail]))).toContain('/pwpath/t');
  expect(flags(undecodedModel(['https://shop.example/pwpath/t?d=x'], [detail], 'vendorHostBlocked'))).toContain('<tr><td>vendorHostBlocked</td><td>1</td><td>shop.example</td></tr>');
});

test('a server container row is labelled, marks probable links and carries the caveat', () => {
  const via = { type: 'hit' as const, id: newId('hit'), runId, stepId: null, requestId: newId('request'), t: 500, vendor: 'meta', event: 'Purchase', consent: { analytics: 'denied', ads: 'denied', adUserData: 'denied', adPersonalization: 'denied', raw: {} }, ids: {}, page: null, transport: 'image', params: {}, fields: [], idFields: [], fieldsComplete: true };
  const request = { type: 'request' as const, id: newId('request'), runId, captured: 'serverContainer' } as unknown as RunRecords['requests'][number];
  const sent = { ...via, id: newId('hit'), requestId: request.id, vendor: 'meta-capi', t: 9000, via: { hitId: via.id, by: 'eventId' as const, confidence: 'probable' as const } };
  const base = records();
  const html = renderReport(buildReportModel({ ...base, hits: [via, sent], requests: [request], results: [] } as RunRecords));
  expect(html).toContain('Meta Conversions API (meta-capi), sent by the server container');
  expect(html).toContain('1 hit, 1 by probable link');
  expect(html).toContain('Stape-only features');
  expect(html).toContain('Verdict: no leaks; 1 server container hit placed by a probable link');
  expect(html).not.toContain('sent by the server container</th><td class="m-nothing"><svg class="glyph" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><circle');
});

test('a report of a run with no server hit has no caveat', () => {
  expect(renderReport(buildReportModel(records()))).not.toContain('Stape-only');
});

test('the header shows the label, escaped, and nothing without one', () => {
  const base = records();
  const html = renderReport(buildReportModel({ ...base, run: { ...base.run, label: 'ca-307', variant: 'ws' } }));
  expect(html).toMatch(/<dt>Variant<\/dt><dd>ws<\/dd>\s*<dt>Label<\/dt><dd>ca-307<\/dd>/);
  expect(renderReport(buildReportModel(base))).not.toContain('<dt>Label</dt>');
});

const SEARCH_DETAIL =
  'Searched 4 requests to non-first-party hosts for 2 values as plain text, URL-encoded, base64, base64url and SHA-256 (hex, base64, base64url), and with the GCL. and fb.1. cookie prefixes. Searched: URL, body and decoded fields. Not searched: headers (Referer and Cookie). Skipped: compressed or binary body 1, body cut at 64 KiB 2, net-log request with no body 0.';

function routeRecords(sinkPostData: string | null, field: string, detail: string): RunRecords {
  const base = records();
  const sink = { ...base.requests[0]!, id: newId('request'), t: 1500, url: 'https://www.googleadservices.com/pagead/conversion/AW-000000001/', postData: sinkPostData };
  const flag = (kind: string, recordIds: string[], d: string, route?: object) => ({ type: 'flag' as const, id: newId('flag'), runId, kind, recordIds, detail: d, ...(route && { route }) }) as RunRecords['flags'][number];
  return {
    ...base,
    requests: [...base.requests, sink],
    flags: [
      flag('canarySearch', [newId('request'), newId('request'), newId('request')], SEARCH_DETAIL),
      flag('identifierRoute', [sink.id], detail, {
        kind: 'unknown',
        source: { source: 'urlParam', name: 'gclid' },
        sink: { requestId: sink.id, host: 'www.googleadservices.com', vendor: 'google-ads', field, transform: 'base64' },
        hops: [],
      }),
    ],
  };
}

const textOf = (html: string) => html.replace(/<[^>]*>/g, ' ');

test('the route section is built from Flag.route, not from the flag detail', () => {
  const detail = 'url param fbclid -> request to detail.example.test, param y, plain';
  const data = routeRecords(null, 'x', detail);
  expect(data.flags[1]!.detail).toContain('fbclid');
  expect(data.flags[1]!.detail).toContain('detail.example.test');
  const html = renderReport(buildReportModel(data));
  const section = html.slice(html.indexOf('Identifier routes'), html.indexOf('Fields seen'));
  expect(section).toContain('gclid');
  expect(section).toContain('www.googleadservices.com');
  expect(section).toContain('FAIL');
  expect(html).not.toContain('fbclid');
  expect(html).not.toContain('detail.example.test');
});

test('6 canaries in 7 requests to one host show one route row', () => {
  const base = routeRecords(null, 'x', 'd');
  const sinks = Array.from({ length: 7 }, (_, i) => ({ ...base.requests.at(-1)!, id: newId('request'), t: 1500 + i }));
  const names = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid'];
  const template = base.flags[1]!;
  const routeFlags = sinks.flatMap((sink) =>
    names.map((name) => ({ ...template, id: newId('flag'), recordIds: [sink.id], route: { ...template.route!, source: { source: 'urlParam' as const, name }, sink: { ...template.route!.sink, requestId: sink.id } } })),
  );
  const data = { ...base, requests: [...base.requests.slice(0, -1), ...sinks], flags: [base.flags[0]!, ...routeFlags] };
  expect(routeFlags).toHaveLength(42);
  const html = renderReport(buildReportModel(data));
  const section = html.slice(html.indexOf('Identifier routes'), html.indexOf('Searched and skipped'));
  const rows = (section.match(/<tr>.*?<\/tr>/g) ?? []).filter((r) => !r.includes('<th'));
  expect(rows).toHaveLength(1);
  for (const text of ['www.googleadservices.com', ...names, '7 requests', 'FAIL']) expect(rows[0]).toContain(text);
});

test('a value-like field is shown as the masked name and the raw key stays out', () => {
  const gclid = 'TEST-GCLID-7-RUN-0001';
  const b64 = Buffer.from(gclid).toString('base64');
  const key = 'jane@shop.example.net';
  const data = routeRecords(JSON.stringify({ [key]: b64 }), '(other)', 'url param gclid -> request');
  expect(data.requests.at(-1)!.postData).toContain(key);
  expect(data.requests.at(-1)!.postData).toContain(b64);
  const html = renderReport(buildReportModel(data));
  expect(html.slice(html.indexOf('Identifier routes'))).toContain('(other)');
  for (const secret of [key, gclid, b64]) expect(html).not.toContain(secret);
});

test('the search list shows the forms, the parts, the request count and the skipped reasons', () => {
  const html = renderReport(buildReportModel(routeRecords(null, 'x', 'd')));
  const text = textOf(html.slice(html.indexOf('Searched and skipped')));
  for (const re of [/base64/, /SHA-256/i, /URL-encoded/i, /URL/, /body/i, /decoded/i, /4 requests/, /headers/i, /Referer/, /Cookie/, /not searched/i]) expect(text).toMatch(re);
  expect(text).toMatch(/Skipped: 3 requests/);
  expect(text).toMatch(/1 compressed or binary body|compressed or binary body:? 1/);
  expect(text).toMatch(/2 body cut at 64 KiB|body cut at 64 KiB:? 2/);
  expect(text).not.toMatch(/net-log request with no body/);
});

test('a run with no canarySearch flag has no route section', () => {
  const html = renderReport(buildReportModel(records()));
  expect(html).not.toContain('Identifier routes');
  expect(html).not.toContain('Searched and skipped');
});

test('the report shows an escaped not-judged note under a passing builtin row only', () => {
  const NOTE = 'order was not judged in the main frame dl<b>x</b>&y: no config command was pushed';
  const html = (expectation: string, message: string) => renderReport(buildReportModel(records({ results: [{ type: 'result', id: newId('result'), runId, expectation, pass: true, evidence: [], message }] })));
  const noted = html('builtin: consentModeOrder', NOTE);
  expect(noted).toContain('order was not judged in the main frame dl&lt;b&gt;x&lt;/b&gt;&amp;y: no config command was pushed');
  expect(noted).not.toContain('<b>x</b>');
  expect(html('builtin: consentModeOrder', 'found it so, plain message')).not.toContain('plain message');
  expect(html('must: {"vendor":"ga4"}', NOTE)).not.toContain('not judged');
});
