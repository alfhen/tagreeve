import { expect, it, vi } from 'vitest';
import type { Request } from '@tagreeve/core';

vi.mock('./selftest.ts', () => ({ runSelfTest: vi.fn(async () => ({ coverage: {}, clockOffset: 1000, sourcePrefix: '' })) }));
vi.mock('./collector.ts', async (importOriginal) => ({ ...(await importOriginal<typeof import('./collector.ts')>()), routeCollector: vi.fn(async () => undefined) }));
vi.mock('@tagreeve/consent', async (importOriginal) => ({ ...(await importOriginal<typeof import('@tagreeve/consent')>()), installConsent: vi.fn(async () => undefined) }));

const { Recorder } = await import('./recorder.ts');

interface Internals {
  init(): Promise<void>;
  extraRequests: Request[];
  browserHitsSince(since: number): { hit: { event: string | null; vendor: string }; url: string }[];
}

const ga4 = (event: string) => `https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001&cid=7777777777.8888888888&en=${event}&gcs=G100`;

function request(id: string, t: number, url: string, captured?: Request['captured']): Request {
  return {
    type: 'request',
    id: id as Request['id'],
    runId: 'run_1' as Request['runId'],
    stepId: null,
    t,
    method: 'GET',
    url,
    resourceType: 'image',
    frameUrl: null,
    initiator: null,
    headers: {},
    postData: null,
    outcome: 'stubbed',
    ...(captured && { captured }),
  };
}

it('browserHitsSince returns the hits of browser requests that started at or after the time, never a server container call', async () => {
  const context = { route: vi.fn(), exposeBinding: vi.fn(), addInitScript: vi.fn(), on: vi.fn() };
  const Ctor = Recorder as unknown as new (...args: unknown[]) => Internals;
  const r = new Ctor({ networkMode: 'stub', site: 'http://localhost' }, { version: () => '1' }, context);
  r.extraRequests.push(
    request('req_before', 1000, ga4('page_view')),
    request('req_at', 2000, ga4('scroll')),
    request('req_after', 3000, ga4('purchase')),
    request('req_server', 3000, ga4('server_only'), 'serverContainer'),
  );
  const seen = r.browserHitsSince(2000).map(({ hit }) => `${hit.vendor} ${hit.event}`);
  expect(seen).toEqual(['ga4 scroll', 'ga4 purchase']);
});
