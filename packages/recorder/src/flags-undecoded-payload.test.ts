import { fileURLToPath } from 'node:url';
import { newId, readRun, type NetworkMode, type Request } from '@tagreeve/core';
import { decoders, encodedQueryValues, guardFieldName, platformHostFor, type TrackerEntry } from '@tagreeve/decoders';
import { describe, expect, test } from 'vitest';
import { buildFlags } from './flags.ts';

const SITE = 'https://shop.example/';
const enc = (value: unknown): string => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64');
const JSON_PAYLOAD = { fake_key: 'pw-fake-value-0001' };
const JSON_ENC = enc(JSON_PAYLOAD);
const PATH_ENC = enc('/x/y?z=1');
const q = (name: string, value: string): string => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;

function req(url: string, over: Partial<Request> = {}): Request {
  return {
    type: 'request', id: newId('request'), runId: newId('run'), stepId: null, t: 1, method: 'GET', url, resourceType: 'image',
    frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'passed', ...over,
  };
}

function undecoded(requests: Request[], opts: { networkMode?: NetworkMode; siteUrl?: string; trackers?: readonly TrackerEntry[] } = {}) {
  const input = { runId: newId('run'), networkMode: opts.networkMode ?? 'stub', siteUrl: opts.siteUrl ?? SITE, requests, hits: [], routedRequestIds: new Set<string>() };
  const flags = buildFlags(opts.trackers ? { ...input, trackers: opts.trackers } : input);
  return flags.filter((f) => f.kind === 'undecodedPayload');
}

const json = (path = '/path/t', name = 'd', over: Partial<Request> = {}) => req(`https://shop.example${path}?${q(name, JSON_ENC)}`, over);
const ADVICE = 'A tracker list entry for this path stubs them, and every other request to the path or under it (--tracker-list).';
const LOADER = 'It looks like a custom loader request for a path that no decoder knows.';

describe('undecodedPayload: the flag', () => {
  test('one flag per path, name and kind, with the count and all ids', () => {
    const jsons = [json(), json(), json()];
    const pathReq = req(`https://shop.example/path/l?${q('k', PATH_ENC)}`);
    expect(decodeURIComponent(q('k', PATH_ENC).slice(2))).toBe(PATH_ENC);
    const flags = undecoded([...jsons, pathReq]);
    expect(flags).toHaveLength(2);
    expect(flags[0]!.recordIds).toEqual(jsons.map((r) => r.id));
    expect(flags[0]!.detail).toBe(`shop.example/path/t: 3 request(s) with an encoded payload in "d" matched no decoder, so stub mode did not stub them. ${ADVICE}`);
    expect(flags[1]!.recordIds).toEqual([pathReq.id]);
    expect(flags[1]!.detail).toBe(`shop.example/path/l: 1 request(s) with an encoded payload in "k" matched no decoder, so stub mode did not stub them. ${LOADER}`);
  });

  test('grouping by name, kind and repeated parameter', () => {
    expect(undecoded([json('/path/t', 'd'), json('/path/t', 'e')])).toHaveLength(2);
    const asPath = req(`https://shop.example/path/t?${q('d', PATH_ENC)}`);
    expect(undecoded([json(), asPath])).toHaveLength(2);
    const twice = req(`https://shop.example/path/t?${q('d', JSON_ENC)}&${q('d', enc({ other: 'pw-fake-value-0002' }))}`);
    const flags = undecoded([twice]);
    expect(flags).toHaveLength(1);
    expect(flags[0]!.recordIds).toEqual([twice.id]);
    expect(flags[0]!.detail).toContain(': 1 request(s) with');
  });
});

describe('undecodedPayload: no flag', () => {
  const control = () => json();

  function pair(name: string, make: () => { control: Request[]; negative: Request[]; opts?: Parameters<typeof undecoded>[1]; controlOpts?: Parameters<typeof undecoded>[1]; check?: () => void }) {
    test(name, () => {
      const { control: c, negative, opts, controlOpts, check } = make();
      expect(undecoded(c, controlOpts ?? opts)).toHaveLength(1);
      check?.();
      expect(undecoded(negative, opts)).toHaveLength(0);
    });
  }

  pair('a decoder matches', () => {
    const meta = { event_name: 'Purchase', event_id: 'evt-12345678', meta_data: { pixel_id: '100000000000001' } };
    const withMeta = req(`https://shop.example/s?${q('a', enc(meta))}`);
    const without = req(`https://shop.example/s?${q('a', enc({ event_name: 'Purchase', event_id: 'evt-12345678' }))}`);
    return { control: [without], negative: [withMeta], check: () => {
      expect(decoders.some((d) => d.match(withMeta))).toBe(true);
      expect(decoders.some((d) => d.match(without))).toBe(false);
    } };
  });

  pair('a tracker list entry lists the path', () => {
    const entry = (paths: string[]): TrackerEntry[] => [{ vendor: 'fixture-vendor', host: 'shop.example', paths, source: 'https://example.com/docs' }];
    const opts = { trackers: entry(['/path/t']) };
    const negative = control();
    return { control: [control()], negative: [negative], controlOpts: { trackers: entry(['/other']) }, opts, check: () => {
      expect(new URL(negative.url).pathname).toBe(opts.trackers[0]?.paths?.[0]);
    } };
  });

  for (const resourceType of ['script', 'document', 'stylesheet']) {
    pair(`a ${resourceType} load`, () => {
      const negative = json('/path/t', 'd', { resourceType });
      return { control: [control()], negative: [negative], check: () => expect(negative.resourceType).toBe(resourceType) };
    });
  }

  test('a subdomain of the site keeps firstPartySubdomain', () => {
    const sub = req(`https://www.shop.example/path/t?${q('d', JSON_ENC)}`);
    expect(undecoded([control()])).toHaveLength(1);
    const flags = buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: SITE, firstPartyHosts: ['*.shop.example'], requests: [sub], hits: [], routedRequestIds: new Set() });
    expect(flags.map((f) => f.kind)).toEqual(['firstPartySubdomain']);
  });

  test('another host keeps unknownDestination', () => {
    const other = req(`https://other.example/path/t?${q('d', JSON_ENC)}`);
    expect(undecoded([control()])).toHaveLength(1);
    const flags = buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: SITE, requests: [other], hits: [], routedRequestIds: new Set() });
    expect(flags.map((f) => f.kind)).toEqual(['unknownDestination']);
  });

  test('a platform host that is the site itself', () => {
    const own = req(`https://shop.app/path/t?${q('d', JSON_ENC)}`);
    expect(platformHostFor(own)).toBeDefined();
    expect(undecoded([control()])).toHaveLength(1);
    const flags = buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: 'https://shop.app/', requests: [own], hits: [], routedRequestIds: new Set() });
    expect(flags.filter((f) => f.kind === 'undecodedPayload')).toHaveLength(0);
  });

  pair('a server container call', () => {
    const negative = json('/path/t', 'd', { captured: 'serverContainer' });
    return { control: [control()], negative: [negative], check: () => expect(negative.captured).toBe('serverContainer') };
  });

  pair('an unload beacon that was stubbed', () => {
    const negative = json('/path/t', 'd', { resourceType: 'ping', outcome: 'stubbed' });
    return {
      control: [json('/path/t', 'd', { resourceType: 'ping', outcome: 'passed' })],
      negative: [negative],
      check: () => { expect(negative.resourceType).toBe('ping'); expect(negative.outcome).toBe('stubbed'); },
    };
  });

  pair('a failed request', () => {
    const negative = json('/path/t', 'd', { outcome: 'failed' });
    return { control: [control()], negative: [negative], check: () => expect(negative.outcome).toBe('failed') };
  });

  pair('a plain value', () => {
    const negative = req(`https://shop.example/path/t?d=shoes`);
    return { control: [control()], negative: [negative], check: () => expect(new URL(negative.url).searchParams.get('d')).toBe('shoes') };
  });

  pair('a base64 path with no query', () => {
    const bare = req(`https://shop.example/path/t?${q('d', enc('/x/yz'))}`);
    return { control: [req(`https://shop.example/path/t?${q('d', enc('/x/yz?z=1'))}`)], negative: [bare], check: () => {
      expect(Buffer.from(enc('/x/yz'), 'base64').toString()).toBe('/x/yz');
      expect(encodedQueryValues(bare.url)).toEqual([]);
    } };
  });

  pair('a JSON body with no query', () => {
    const post = { method: 'POST', resourceType: 'fetch', postData: JSON.stringify(JSON_PAYLOAD) };
    return { control: [req(`https://shop.example/path/t?${q('d', JSON_ENC)}`, post)], negative: [req('https://shop.example/path/t', post)] };
  });

  test.each(['server', 'live'] as const)('%s mode', (networkMode) => {
    expect(undecoded([control()])).toHaveLength(1);
    expect(undecoded([control()], { networkMode })).toHaveLength(0);
  });
});

describe('undecodedPayload: privacy', () => {
  const NAME = 'pw.user@example.test';

  test('a value-like segment and name show (other) and give no advice', () => {
    const hex = 'a'.repeat(32);
    expect(undecoded([json('/path/t', NAME)])[0]!.detail).toContain('--tracker-list');
    const flags = undecoded([json(`/path/${hex}/t`, NAME)]);
    expect(flags).toHaveLength(1);
    expect(flags[0]!.detail.startsWith('shop.example/path/(other)/t:')).toBe(true);
    expect(flags[0]!.detail).toContain('in "(other)"');
    expect(flags[0]!.detail).not.toContain('--tracker-list');
    expect(flags[0]!.detail).not.toContain(hex);
  });

  test('an email in a sandbox prefix is masked', () => {
    const flags = undecoded([json('/web-pixels@1/sandbox/pw.user@example.test/x')]);
    expect(flags).toHaveLength(1);
    expect(flags[0]!.detail).toContain('(other)');
    expect(flags[0]!.detail).not.toContain('pw.user');
    expect(flags[0]!.detail).not.toContain('--tracker-list');
  });

  test('requests group by the masked path', () => {
    const a = json(`/path/${'a'.repeat(32)}/t`);
    const b = json(`/path/${'b'.repeat(32)}/t`);
    const flags = undecoded([a, b]);
    expect(flags).toHaveLength(1);
    expect(flags[0]!.recordIds).toEqual([a.id, b.id]);
    expect(flags[0]!.detail).toContain(': 2 request(s) with');
  });

  test('requests group by the masked name', () => {
    const a = json('/path/t', 'pw.user@example.test');
    const b = json('/path/t', 'pw.other@example.test');
    const names = [a, b].map((r) => encodedQueryValues(r.url)[0]!.name);
    expect(names[0]).not.toBe(names[1]);
    for (const n of names) expect(guardFieldName(n)).toBe('(other)');
    const flags = undecoded([a, b]);
    expect(flags).toHaveLength(1);
    expect(flags[0]!.detail.startsWith('shop.example/path/t: 2 request(s) with an encoded payload in "(other)"')).toBe(true);
    expect(flags[0]!.recordIds).toEqual([a.id, b.id]);
    expect(flags[0]!.detail).not.toContain('pw.user');
    expect(flags[0]!.detail).not.toContain('pw.other');
  });

  test('the detail holds no part of the payload', () => {
    const r = json();
    expect(r.url).toContain(encodeURIComponent(JSON_ENC));
    expect(encodedQueryValues(r.url)[0]!.text).toContain('pw-fake-value-0001');
    const detail = undecoded([r])[0]!.detail;
    for (const leak of [JSON_ENC, encodeURIComponent(JSON_ENC), 'pw-fake-value-0001', 'fake_key']) expect(detail).not.toContain(leak);
  });
});

describe('undecodedPayload: advice', () => {
  test('advice only for a json payload on an unmasked path with no trailing slash', () => {
    const tracker = (path: string) => undecoded([json(path)])[0]!.detail;
    expect(tracker('/path/t')).toContain('--tracker-list');
    expect(tracker('/path/t')).not.toContain('custom loader');
    for (const path of ['/', '/path/']) {
      const detail = tracker(path);
      expect(detail.endsWith('so stub mode did not stub them.')).toBe(true);
      expect(detail).not.toContain('--tracker-list');
      expect(detail).not.toContain('tracker list');
    }
  });

  test('a path payload says it looks like a custom loader request', () => {
    const detail = undecoded([req(`https://shop.example/path/t?${q('k', PATH_ENC)}`)])[0]!.detail;
    expect(detail).toContain(LOADER);
    expect(detail).not.toContain('--tracker-list');
    expect(detail).not.toContain('tracker list');
  });
});

describe('undecodedPayload: a real recorded run', () => {
  test('site/demo/accept.jsonl gives the same flags as before and no undecodedPayload', async () => {
    const records = await readRun(fileURLToPath(new URL('../../../site/demo/accept.jsonl', import.meta.url)));
    const siteHost = new URL(records.run.site).hostname;
    expect(records.requests.some((r) => new URL(r.url).hostname === siteHost)).toBe(true);
    const flags = buildFlags({
      runId: records.run.id, networkMode: 'stub', siteUrl: records.run.site, requests: records.requests, hits: records.hits,
      routedRequestIds: new Set(records.requests.map((r) => r.id)),
    });
    expect(flags.map((f) => f.kind)).toEqual(['firstPartySubdomain', 'firstPartySubdomain', 'firstPartySubdomain', 'firstPartySubdomain', 'sandboxPageUrl', 'sandboxPageUrl']);
  });
});
