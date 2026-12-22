import { expect, it, vi } from 'vitest';
import type { Request } from '@tagreeve/core';
import { decodeRequest } from '@tagreeve/decoders';

const { Recorder } = await import('./recorder.ts');

interface Internals {
  requests: Map<object, Request>;
  extraRequests: Request[];
  browserHitsSince(since: number): { hit: { event: string | null; vendor: string }; url: string }[];
}

const ga4 = (event: string) => `https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001&cid=7777777777.8888888888&en=${event}&gcs=G100`;

function request(id: string, t: number, event: string, captured?: Request['captured']): Request {
  return {
    type: 'request',
    id: id as Request['id'],
    runId: 'run_1' as Request['runId'],
    stepId: null,
    t,
    method: 'GET',
    url: ga4(event),
    resourceType: 'image',
    frameUrl: null,
    initiator: null,
    headers: {},
    postData: null,
    outcome: 'stubbed',
    ...(captured && { captured }),
  };
}

it('browserHitsSince returns the hits of browser requests that started at or after the time, never a server container call', () => {
  const Ctor = Recorder as unknown as new (...args: unknown[]) => Internals;
  const r = new Ctor({ networkMode: 'stub', site: 'http://localhost' }, { version: () => '1' }, { on: vi.fn() });
  r.requests.set({}, request('req_before', 1000, 'page_view'));
  r.requests.set({}, request('req_at', 2000, 'scroll'));
  r.extraRequests.push(request('req_after', 3000, 'purchase'), request('req_server', 3000, 'server_only', 'serverContainer'));
  // Each request decodes to a hit, so only the time and the server filter can leave one out.
  const all = [...r.requests.values(), ...r.extraRequests];
  expect(all.map((q) => decodeRequest(q, undefined, []).length)).toEqual([1, 1, 1, 1]);
  expect(r.browserHitsSince(0).map(({ hit }) => hit.event)).toEqual(['page_view', 'scroll', 'purchase']);
  expect(r.browserHitsSince(2000).map(({ hit }) => `${hit.vendor} ${hit.event}`)).toEqual(['ga4 scroll', 'ga4 purchase']);
});
