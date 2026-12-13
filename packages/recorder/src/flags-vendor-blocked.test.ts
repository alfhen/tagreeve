import { newId, type NetworkMode, type Request } from '@tagreeve/core';
import { trackerList, vendorsOfHost } from '@tagreeve/decoders';
import { describe, expect, test } from 'vitest';
import { buildFlags } from './flags.ts';

const REFUSED = 'net::ERR_CONNECTION_REFUSED';
const ENDING = 'A DNS or ad-block filter on this machine may block it.';

function req(url: string, over: Partial<Request> = {}): Request {
  return {
    type: 'request', id: newId('request'), runId: newId('run'), stepId: null, t: 1, method: 'GET', url, resourceType: 'script',
    frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'failed', failure: REFUSED, ...over,
  };
}

function blockedFlags(requests: Request[], networkMode: NetworkMode = 'stub') {
  const flags = buildFlags({ runId: newId('run'), networkMode, siteUrl: 'https://shop.example/', requests, hits: [], routedRequestIds: new Set() });
  return flags.filter((f) => f.kind === 'vendorHostBlocked');
}

function bingRequests() {
  return [
    req('https://bat.bing.com/bat.js?ti=1'),
    req('https://bat.bing.com/action/0?evt=pageLoad', { resourceType: 'image' }),
    req('https://bat.bing.com/bat.js?ti=2', { failure: 'net::ERR_NAME_NOT_RESOLVED' }),
  ];
}

describe('vendorHostBlocked', () => {
  test.each(['stub', 'server', 'live'] as const)('one flag per host in %s mode', (mode) => {
    const requests = bingRequests();
    const flags = blockedFlags(requests, mode);
    expect(flags).toHaveLength(1);
    expect(flags[0]!.recordIds).toEqual(requests.map((r) => r.id));
    const detail = flags[0]!.detail;
    expect(detail.startsWith('bat.bing.com (microsoft-uet): 3 requests failed')).toBe(true);
    expect(detail.match(/net::ERR_CONNECTION_REFUSED/g)).toHaveLength(1);
    expect(detail).toContain('2 with net::ERR_CONNECTION_REFUSED');
    expect(detail.match(/net::ERR_NAME_NOT_RESOLVED/g)).toHaveLength(1);
    expect(detail).toContain('1 with net::ERR_NAME_NOT_RESOLVED');
    expect(detail.endsWith(ENDING)).toBe(true);
    for (const leak of ['/', '?', 'bat.js', 'https:']) expect(detail).not.toContain(leak);
  });

  test('the detail is the same in every mode', () => {
    const requests = bingRequests();
    const details = (['stub', 'server', 'live'] as const).map((m) => blockedFlags(requests, m)[0]!.detail);
    expect(new Set(details).size).toBe(1);
  });

  test('one request reads in the singular', () => {
    expect(blockedFlags([req('https://bat.bing.com/bat.js?ti=1')])[0]!.detail).toBe(`bat.bing.com (microsoft-uet): 1 request failed with ${REFUSED}. ${ENDING}`);
  });

  test('a tracker list entry makes its host a catalog host', () => {
    const trackers = [{ vendor: 'fixture-vendor', host: 'blocked.localhost', source: 'https://vendor.example/docs' }];
    const requests = [req('http://blocked.localhost:1/lib.js?v=1')];
    const flags = buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: 'https://shop.example/', trackers, requests, hits: [], routedRequestIds: new Set() });
    expect(flags.filter((f) => f.kind === 'vendorHostBlocked').map((f) => f.detail)).toEqual([`blocked.localhost (fixture-vendor): 1 request failed with ${REFUSED}. ${ENDING}`]);
    expect(blockedFlags(requests)).toEqual([]);
  });

  describe('is not counted', () => {
    const positive = () => req('https://bat.bing.com/bat.js?ti=1');
    const negatives: [string, Request][] = [
      ['another code', req('https://bat.bing.com/bat.js?ti=1', { failure: 'net::ERR_ABORTED' })],
      ['a host outside the catalog', req('https://cdn.shop.example/bat.js?ti=1')],
      ['a server container call', req('https://bat.bing.com/bat.js?ti=1', { captured: 'serverContainer' })],
      ['a request that did not fail', req('https://bat.bing.com/bat.js?ti=1', { outcome: 'passed', failure: undefined })],
    ];

    test('the negatives hold their one difference', () => {
      expect(negatives[0]![1]).toMatchObject({ failure: 'net::ERR_ABORTED' });
      expect(new URL(negatives[0]![1].url).host).toBe('bat.bing.com');
      expect(vendorsOfHost('cdn.shop.example', trackerList)).toEqual([]);
      expect(negatives[2]![1].captured).toBe('serverContainer');
      expect(negatives[3]![1].outcome).not.toBe('failed');
    });

    test.each(negatives.map(([name, r]) => [name, r] as const))('%s, alone', (_name, r) => {
      expect(blockedFlags([r])).toEqual([]);
    });

    test('next to a counted request', () => {
      const good = positive();
      const flags = blockedFlags([good, ...negatives.map(([, r]) => r)]);
      expect(flags).toHaveLength(1);
      expect(flags[0]!.recordIds).toEqual([good.id]);
      expect(flags[0]!.detail).toContain(`1 request failed with ${REFUSED}`);
      expect(flags[0]!.detail).not.toContain('ERR_ABORTED');
      expect(flags.some((f) => f.detail.startsWith('cdn.shop.example ('))).toBe(false);
    });
  });
});
