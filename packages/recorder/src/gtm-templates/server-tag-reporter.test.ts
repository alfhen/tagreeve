import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MARKER_HEADER, MARKER_VALUE } from '../server-container/marker.ts';
import { runSandbox } from './sandbox.test-helper.ts';
import type { SandboxHost } from './sandbox.test-helper.ts';
import { readTemplateSections } from './tpl.ts';

const text = readFileSync(new URL('./server-tag-reporter.tpl', import.meta.url), 'utf8');
const template = readTemplateSections(text);
const URL_ALLOWED = 'https://collector.tagreeve.invalid/server-tag-report';

const host: SandboxHost = {
  data: { nameKey: 'name' },
  headers: { 'x-tagreeve': '1' },
  eventData: { event_name: 'purchase' },
  containerVersion: { containerId: 'GTM-PWTEST1', version: '3' },
  clientName: 'GA4 (App)',
};
const tags = [
  { id: '11', status: 'success', executionTime: 4, name: 'GA4 - Purchase' },
  { id: '13', status: 'failure', executionTime: 9 },
];

const run = (h: SandboxHost = host) => runSandbox(template.sandboxedJs, template.permissions, h);

describe('server tag reporter template', () => {
  it('sends one report after the event, with gtmOnSuccess called before the callback runs', () => {
    const r = run();
    expect(r.callbacks).toHaveLength(1);
    expect(r.successCalls).toBe(1);
    expect(r.callbacksAtSuccess).toEqual([1]);
    expect(r.requests).toHaveLength(0);
    r.fireEvent('GTM-PWTEST1', { tags });
    expect(r.requests).toHaveLength(1);
    const request = r.requests[0]!;
    expect(request.url).toBe(URL_ALLOWED);
    expect(request.options).toEqual({
      method: 'POST',
      timeout: 2000,
      headers: { 'content-type': 'application/json' },
    });
    expect(typeof request.body).toBe('string');
    expect(JSON.parse(request.body as string)).toEqual({
      v: 1,
      container: 'GTM-PWTEST1',
      event: 'purchase',
      version: '3',
      client: 'GA4 (App)',
      tags: [
        { id: '11', status: 'success', executionTime: 4, name: 'GA4 - Purchase' },
        { id: '13', status: 'failure', executionTime: 9, name: null },
      ],
    });
  });

  it('sends a number tag ID and a number version as strings', () => {
    const r = run({ ...host, containerVersion: { containerId: 'GTM-PWTEST1', version: 12 } });
    r.fireEvent('GTM-PWTEST1', { tags: [{ id: 11, status: 'success', executionTime: 1 }] });
    const body = JSON.parse(r.requests[0]!.body as string) as { version: string; tags: { id: string }[] };
    expect(body.version).toBe('12');
    expect(body.tags[0]!.id).toBe('11');
  });

  it('reads the name from the nameKey field and reports an event with no tags list as empty', () => {
    const r = run({ ...host, data: { nameKey: 'label' } });
    r.fireEvent('GTM-PWTEST1', { tags: [{ id: '1', status: 'success', executionTime: 1, name: 'x', label: 'y' }] });
    expect((JSON.parse(r.requests[0]!.body as string) as { tags: { name: string }[] }).tags[0]!.name).toBe('y');
    const empty = run();
    empty.fireEvent('GTM-PWTEST1', {});
    expect((JSON.parse(empty.requests[0]!.body as string) as { tags: unknown[] }).tags).toEqual([]);
  });

  describe('the self filter', () => {
    const E = { id: '12', status: 'success', executionTime: 1, name: 'Tagreeve reporter' };
    const idsOf = (h: SandboxHost, entries: Record<string, unknown>[]) => {
      const r = run(h);
      r.fireEvent('GTM-PWTEST1', { tags: entries });
      expect(r.requests).toHaveLength(1);
      return JSON.parse(r.requests[0]!.body as string) as { tags: Record<string, unknown>[] };
    };
    const selfHost: SandboxHost = { ...host, data: { nameKey: 'name', selfKey: 'self' } };

    it('leaves out the entry marked tagreeveReporter 1 and keeps only id, status, executionTime and name', () => {
      const marked = { ...E, tagreeveReporter: '1' };
      expect(marked.tagreeveReporter).toBe('1');
      const body = idsOf(host, [...tags, marked]);
      expect(body.tags.map((t) => t.id)).toEqual(['11', '13']);
      for (const t of body.tags) expect(Object.keys(t).sort()).toEqual(['executionTime', 'id', 'name', 'status']);
    });

    it.each([['string', '1'], ['number', 1]])('with selfKey set, drops an entry whose value is the %s 1', (_kind, value) => {
      const entry = { ...E, self: value };
      expect(entry.self).toBe(value);
      expect(idsOf(selfHost, [entry]).tags).toEqual([]);
    });

    it.each([
      ['false', { ...E, self: false }, 'self', false],
      ['the string 0', { ...E, self: '0' }, 'self', '0'],
      ['a different key', { ...E, tagreeveReporter: '1' }, 'tagreeveReporter', '1'],
    ])('with selfKey set, keeps an entry with %s', (_label, entry, key, value) => {
      expect((entry as Record<string, unknown>)[key]).toBe(value);
      expect(idsOf(selfHost, [entry]).tags.map((t) => t.id)).toEqual(['12']);
    });

    it('reports every entry when none is marked', () => {
      expect(idsOf(selfHost, tags).tags.map((t) => t.id)).toEqual(['11', '13']);
    });

    it('still sends one report, with no tags, when the only entry is the marked reporter', () => {
      const marked = { ...E, tagreeveReporter: '1' };
      expect(marked.tagreeveReporter).toBe('1');
      expect(idsOf(host, [marked]).tags).toEqual([]);
    });

    it('reports an entry without the metadata even when it is named like the reporter', () => {
      expect('tagreeveReporter' in E).toBe(false);
      expect(idsOf(host, [tags[0]!, E, tags[1]!]).tags.map((t) => t.id)).toEqual(['11', '12', '13']);
    });
  });

  describe('the TESTS section', () => {
    const scenarios = template.sections['TESTS']!
      .split('\n')
      .reduce<{ name: string; lines: string[] }[]>((all, line) => {
        const m = /^- name: (.*)$/.exec(line);
        if (m) all.push({ name: m[1]!, lines: [] });
        else if (all.length > 0) all.at(-1)!.lines.push(line);
        return all;
      }, []);

    it('has the two original scenarios and a third one for the self filter', () => {
      expect(scenarios.map((s) => s.name)).toEqual([
        'Reports the tags of an event once and succeeds',
        'Does nothing without the marker header',
        "Leaves the reporter's own entry out of the report",
      ]);
    });

    it('sends a string mark, a number mark and a plain entry, and expects the body the template sends', () => {
      expect(scenarios).toHaveLength(3);
      const code = scenarios[2]!.lines.join('\n');
      const listText = /tags: (\[.*\])\}\);/.exec(code)![1]!;
      const list = new Function(`return ${listText};`)() as Record<string, unknown>[];
      expect(list).toHaveLength(3);
      expect(list.filter((t) => t['tagreeveReporter'] === '1')).toHaveLength(1);
      expect(list.filter((t) => t['tagreeveReporter'] === 1)).toHaveLength(1);
      expect(list.filter((t) => !('tagreeveReporter' in t))).toHaveLength(1);
      const call = /assertApi\('sendHttpRequest'\)\.wasCalledWith\(.*, '(\{.*\})'\);/.exec(code);
      expect(call).not.toBeNull();
      const r = run();
      r.fireEvent('GTM-PWTEST1', { tags: list });
      expect(r.requests).toHaveLength(1);
      expect(r.requests[0]!.body).toBe(call![1]);
      const sent = JSON.parse(call![1]!) as { tags: { id: string }[] };
      expect(sent.tags.map((t) => t.id)).toEqual(['11']);
    });
  });

  it('runs no callback for a snippet that never signals completion', () => {
    const r = runSandbox(`require('addEventCallback')(function () { throw new Error('ran'); });`, template.permissions, host);
    expect(r.callbacks).toHaveLength(1);
    expect(() => r.fireEvent('GTM-PWTEST1', { tags })).not.toThrow();
  });

  describe.each([
    ['no x-tagreeve header', {}, (h: Record<string, string>) => expect('x-tagreeve' in h).toBe(false)],
    ['another value', { 'x-tagreeve': '0' }, (h: Record<string, string>) => expect(h['x-tagreeve']).toBe('0')],
    [
      'the value under another header name',
      { 'x-other': '1' },
      (h: Record<string, string>) => {
        expect(h['x-other']).toBe('1');
        expect('x-tagreeve' in h).toBe(false);
      },
    ],
  ])('with %s', (_name, headers, check) => {
    it('registers no callback, sends nothing and calls gtmOnSuccess once', () => {
      check(headers);
      const r = run({ ...host, headers });
      r.fireEvent('GTM-PWTEST1', { tags });
      expect(r.callbacks).toHaveLength(0);
      expect(r.requests).toHaveLength(0);
      expect(r.successCalls).toBe(1);
    });
  });

  it('sends nothing but the event name from the event and the request', () => {
    const planted = [
      'planted-email-value',
      '192.0.2.77',
      'https://shop.example.invalid/planted-location',
      'G1--planted-consent',
      '/g/collect/planted-path',
      'planted-query=1',
      'planted-cookie=1',
      'planted-header',
    ];
    const withPlants: SandboxHost = {
      ...host,
      eventData: {
        event_name: 'purchase',
        'user_data.email_address': planted[0],
        ip_override: planted[1],
        page_location: planted[2],
        'x-ga-gcs': planted[3],
      },
      requestPath: planted[4],
      requestQueryString: planted[5],
      headers: { 'x-tagreeve': '1', cookie: planted[6]!, 'x-other': planted[7]! },
    };
    const input = JSON.stringify(withPlants);
    for (const value of planted) expect(input).toContain(value);
    const r = run(withPlants);
    r.fireEvent('GTM-PWTEST1', { tags });
    expect(r.requests).toHaveLength(1);
    const sent = JSON.stringify(r.requests[0]);
    for (const value of planted) expect(sent).not.toContain(value);
  });

  it('is a SERVER tag template with no web section and the five planned permissions', () => {
    expect(Object.keys(template.sections)).toEqual([
      'TERMS_OF_SERVICE',
      'INFO',
      'TEMPLATE_PARAMETERS',
      'SANDBOXED_JS_FOR_SERVER',
      'SERVER_PERMISSIONS',
      'TESTS',
      'NOTES',
    ]);
    const info = JSON.parse(template.sections['INFO']!);
    expect(info.type).toBe('TAG');
    expect(info.containerContexts).toEqual(['SERVER']);
    expect(template.sandboxedJs).not.toBe('');
    expect(template.permissions.map((p) => [p.id, p.keys]).sort()).toEqual(
      [
        ['read_event_metadata', []],
        ['read_request', ['x-tagreeve']],
        ['send_http', [URL_ALLOWED]],
        ['read_event_data', ['event_name']],
        ['read_container_data', []],
      ].sort(),
    );
  });

  it('is refused every API its permissions do not allow', () => {
    const p = template.permissions;
    const call = (js: string) => () => runSandbox(js, p, host);
    expect(call(`require('sendHttpRequest')('https://collector.tagreeve.invalid/other', {}, '')`)).toThrow(/no permission/);
    expect(call(`require('sendHttpRequest')('https://example.invalid/server-tag-report', {}, '')`)).toThrow(/no permission/);
    expect(call(`require('getRequestHeader')('cookie')`)).toThrow(/no permission/);
    expect(call(`require('getEventData')('page_location')`)).toThrow(/no permission/);
    for (const api of ['getAllEventData', 'getRequestBody', 'getRequestPath', 'getRequestQueryString']) {
      expect(call(`require('${api}')`)).toThrow(/not granted/);
    }
  });

  it('runs under its own permissions, never requires getAllEventData, and fails when any one is removed', () => {
    const r = run();
    expect(r.required).not.toContain('getAllEventData');
    expect(template.permissions).toHaveLength(5);
    for (const { id } of template.permissions) {
      const without = template.permissions.filter((p) => p.id !== id);
      expect(without).toHaveLength(4);
      expect(() => runSandbox(template.sandboxedJs, without, host)).toThrow(/not granted/);
    }
  });

  it('reads the marker header name and value that marker.ts owns', () => {
    const read = template.permissions.find((p) => p.id === 'read_request')!;
    expect(read.keys).toEqual([MARKER_HEADER]);
    const r = run({ ...host, headers: { [MARKER_HEADER]: MARKER_VALUE } });
    r.fireEvent('GTM-PWTEST1', { tags });
    expect(r.requests).toHaveLength(1);
    expect(r.headerReads).toEqual([MARKER_HEADER]);
    const other = run({ ...host, headers: { [MARKER_HEADER]: `${MARKER_VALUE}0` } });
    other.fireEvent('GTM-PWTEST1', { tags });
    expect(other.requests).toHaveLength(0);
    expect(template.sandboxedJs).toContain(`getRequestHeader('${MARKER_HEADER}') === '${MARKER_VALUE}'`);
  });

  it('grants header access in the sGTM form and is refused without headersAllowed', () => {
    const read = template.permissions.find((p) => p.id === 'read_request')!;
    expect(read.params).toMatchObject({ requestAccess: 'specific', headersAllowed: true });
    const params = { ...read.params };
    delete params['headersAllowed'];
    expect(Object.keys(params)).toHaveLength(Object.keys(read.params).length - 1);
    const permissions = template.permissions.map((p) => (p === read ? { ...p, params } : p));
    expect(() =>
      runSandbox(template.sandboxedJs, permissions, { ...host, headers: { [MARKER_HEADER]: MARKER_VALUE } }),
    ).toThrow(/getRequestHeader/);
  });
});
