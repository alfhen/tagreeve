import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageTimeToEpoch } from '@tagreeve/core';
import type { DataLayerEvent, Hit } from '@tagreeve/core';
import { buildUnloadGapFlags } from './flags.ts';

vi.mock('./selftest.ts', () => ({ runSelfTest: vi.fn(async () => ({ coverage: {}, clockOffset: 1000, sourcePrefix: '' })) }));
vi.mock('./collector.ts', async (importOriginal) => ({ ...(await importOriginal<typeof import('./collector.ts')>()), routeCollector: vi.fn(async () => undefined) }));
vi.mock('@tagreeve/consent', async (importOriginal) => ({ ...(await importOriginal<typeof import('@tagreeve/consent')>()), installConsent: vi.fn(async () => undefined) }));

const { Recorder } = await import('./recorder.ts');
const { DATALAYER_BINDING } = await import('./datalayer.ts');
const { UNLOAD_BINDING } = await import('./unload.ts');

const CLOCK_OFFSET = 1000;
const START_B = 5_000_000;

type Handler = (source: unknown, payload: unknown) => unknown;
interface Internals {
  init(): Promise<void>;
  countNavigation(request: unknown): void;
  frameDocumentId(frame: unknown): string;
  requestFrameId(request: unknown): string | null;
  dataLayerEvents: DataLayerEvent[];
  dataLayerReassigns: Array<{ n: number; t: number; doc: string }>;
  eventFrames: Map<string, { id: string | null; url: string | null }>;
  requestFrameIds: Map<string, string>;
}

async function setup() {
  const handlers = new Map<string, Handler>();
  const context = {
    route: vi.fn(async () => undefined),
    exposeBinding: vi.fn(async (name: string, fn: Handler) => void handlers.set(name, fn)),
    addInitScript: vi.fn(async () => undefined),
    on: vi.fn(),
  };
  const Ctor = Recorder as unknown as new (...args: unknown[]) => Internals;
  const r = new Ctor({ networkMode: 'stub', site: 'http://localhost' }, { version: () => '1' }, context);
  await r.init();
  const page: { mainFrame: () => object } = { mainFrame: () => main };
  const main = { page: () => page, url: () => 'http://localhost/' };
  const frame = { page: () => page, url: () => 'http://localhost/frame.html' };
  const source = { frame, page };
  const navigate = (at: number) => {
    vi.setSystemTime(at);
    r.countNavigation({ isNavigationRequest: () => true, frame: () => frame });
  };
  const push = (payload: Record<string, unknown>) => handlers.get(DATALAYER_BINDING)!(source, payload);
  return { r, handlers, frame, source, navigate, push };
}

const payload = (d: unknown, t: number, event = 'add_to_cart') => ({ t, args: JSON.stringify(['event', event]), d, a: 1 });
const epoch = (t: number) => pageTimeToEpoch(t, CLOCK_OFFSET);

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

describe('the document of an embedded-frame push', () => {
  it('(a) keeps the document of a bound token whether handled before or after the next navigation was counted', async () => {
    const { r, frame, navigate, push } = await setup();
    navigate(START_B - 1000);
    const docA = r.frameDocumentId(frame);
    push(payload('tokenA', START_B - 900 - CLOCK_OFFSET));
    navigate(START_B);
    expect(r.frameDocumentId(frame)).not.toBe(docA);
    push(payload('tokenA', START_B - 100 - CLOCK_OFFSET));
    const [first, second] = r.dataLayerEvents;
    expect(r.eventFrames.get(first!.id)!.id).toBe(docA);
    expect(r.eventFrames.get(second!.id)!.id).toBe(docA);
  });

  it('(b) gives a never-seen token with a push time before the navigation start to the earlier document', async () => {
    const { r, frame, navigate, push } = await setup();
    navigate(START_B - 1000);
    const docA = r.frameDocumentId(frame);
    navigate(START_B);
    const t = START_B - 50 - CLOCK_OFFSET;
    expect(epoch(t)).toBeLessThan(START_B);
    push(payload('tokenNew', t));
    expect(r.eventFrames.get(r.dataLayerEvents[0]!.id)!.id).toBe(docA);
  });

  it('(c) gives a never-seen token with a push time after the navigation start to the new document', async () => {
    const { r, frame, navigate, push } = await setup();
    navigate(START_B - 1000);
    navigate(START_B);
    const t = START_B + 50 - CLOCK_OFFSET;
    expect(epoch(t)).toBeGreaterThan(START_B);
    push(payload('tokenNew', t));
    expect(r.eventFrames.get(r.dataLayerEvents[0]!.id)!.id).toBe(r.frameDocumentId(frame));
  });

  it('(d) gives a never-seen token pushed exactly at the navigation start to the new document', async () => {
    const { r, frame, navigate, push } = await setup();
    navigate(START_B - 1000);
    const docA = r.frameDocumentId(frame);
    navigate(START_B);
    const t = START_B - CLOCK_OFFSET;
    expect(epoch(t)).toBe(START_B);
    push(payload('tokenNew', t));
    const doc = r.eventFrames.get(r.dataLayerEvents[0]!.id)!.id;
    expect(doc).toBe(r.frameDocumentId(frame));
    expect(doc).not.toBe(docA);
  });

  it('gives a never-seen token the document current at its push time when two starts were counted after it', async () => {
    const { r, frame, navigate, push } = await setup();
    navigate(START_B - 1000);
    const docA = r.frameDocumentId(frame);
    navigate(START_B);
    navigate(START_B + 80);
    const t = START_B - 20 - CLOCK_OFFSET;
    expect(epoch(t)).toBeLessThan(START_B);
    push(payload('tokenHop', t));
    expect(r.eventFrames.get(r.dataLayerEvents[0]!.id)!.id).toBe(docA);
  });

  it('applies no push-time rule to a token Node already bound', async () => {
    const { r, frame, navigate, push } = await setup();
    navigate(START_B - 1000);
    const docA = r.frameDocumentId(frame);
    push(payload('tokenA', START_B - 900 - CLOCK_OFFSET));
    expect(r.eventFrames.get(r.dataLayerEvents[0]!.id)!.id).toBe(docA);
    navigate(START_B);
    const late = payload('tokenA', START_B + 50 - CLOCK_OFFSET);
    expect(epoch(late.t)).toBeGreaterThan(START_B);
    push(late);
    const fresh = { ...late, d: 'tokenNeverSeen' };
    expect(Object.keys(fresh)).toEqual(Object.keys(late));
    push(fresh);
    expect(r.eventFrames.get(r.dataLayerEvents[1]!.id)!.id).toBe(docA);
    expect(r.eventFrames.get(r.dataLayerEvents[2]!.id)!.id).toBe(r.frameDocumentId(frame));
    expect(r.eventFrames.get(r.dataLayerEvents[2]!.id)!.id).not.toBe(docA);
  });

  it('gives a push with no token or a non-string token the frame current document', async () => {
    const { r, frame, navigate, push } = await setup();
    navigate(START_B - 1000);
    const docA = r.frameDocumentId(frame);
    const none: Record<string, unknown> = payload(undefined, START_B - CLOCK_OFFSET);
    delete none.d;
    const numeric = payload(42, START_B - CLOCK_OFFSET);
    expect('d' in none).toBe(false);
    expect(typeof numeric.d).toBe('number');
    expect(() => push(none)).not.toThrow();
    expect(() => push(numeric)).not.toThrow();
    expect(r.dataLayerEvents).toHaveLength(2);
    for (const event of r.dataLayerEvents) expect(r.eventFrames.get(event.id)!.id).toBe(docA);
  });
});

describe('what stays on the frame current document', () => {
  it('takes B for a reassign post, an unload-time send and a request', async () => {
    const { r, handlers, frame, source, navigate, push } = await setup();
    navigate(START_B - 1000);
    push(payload('tokenA', START_B - 900 - CLOCK_OFFSET));
    navigate(START_B);
    const docB = r.frameDocumentId(frame);

    const reassign = { t: START_B + 10 - CLOCK_OFFSET, args: '[]', reassigned: true };
    expect(reassign).not.toHaveProperty('d');
    push(reassign);
    expect(r.dataLayerReassigns.at(-1)!.doc).toBe(docB);

    const unload = { key: 'k1', method: 'POST', url: 'https://example.com/g/collect', resourceType: 'fetch', postData: null, frameUrl: 'http://localhost/frame.html', queuedAt: START_B };
    const before = new Set(r.requestFrameIds.keys());
    handlers.get(UNLOAD_BINDING)!(source, unload);
    const added = [...r.requestFrameIds.entries()].filter(([id]) => !before.has(id));
    expect(added).toHaveLength(1);
    expect(added[0]![1]).toBe(docB);

    expect(r.requestFrameId({ frame: () => frame })).toBe(docB);
  });
});

describe('records and unload gap', () => {
  it('adds no key to a record and keeps the frame number for both documents', async () => {
    const { r, navigate, push } = await setup();
    navigate(START_B - 1000);
    push(payload('tokenSecretA', START_B - 900 - CLOCK_OFFSET));
    navigate(START_B);
    push(payload('tokenSecretB', START_B + 50 - CLOCK_OFFSET, 'purchase'));
    const allowed = ['type', 'id', 'runId', 'stepId', 't', 'event', 'gtmUniqueEventId', 'args', 'isConsentCommand', 'frame', 'layer'];
    expect(r.dataLayerEvents).toHaveLength(2);
    for (const event of r.dataLayerEvents) {
      expect(Object.keys(event).filter((k) => !allowed.includes(k))).toEqual([]);
      expect(JSON.stringify(event)).not.toContain('tokenSecret');
    }
    const [a, b] = r.dataLayerEvents;
    expect(a!.frame).toEqual({ main: false, n: a!.frame!.n });
    expect(b!.frame).toEqual(a!.frame);
  });

  for (const order of ['before', 'after'] as const) {
    it(`reports one unload gap with the push as evidence when the push is handled ${order} the navigation was counted`, async () => {
      const { r, frame, navigate, push } = await setup();
      navigate(START_B - 1000);
      const pushAt = START_B - 20 - CLOCK_OFFSET;
      if (order === 'before') {
        push(payload('tokenNew', pushAt));
        navigate(START_B);
      } else {
        navigate(START_B);
        push(payload('tokenNew', pushAt));
      }
      const docB = r.frameDocumentId(frame);
      const event = r.dataLayerEvents[0]!;
      const hit = { type: 'hit', id: 'hit_1', vendor: 'ga4', event: 'other_frame_ga', t: START_B + 100, requestId: 'req_1' } as unknown as Hit;
      const flags = buildUnloadGapFlags({
        runId: 'run_1' as never,
        networkMode: 'stub',
        events: [event],
        hits: [hit],
        navigations: [],
        runEnd: START_B + 2000,
        eventFrames: r.eventFrames,
        requestFrames: new Map([['req_1', { id: docB, url: 'http://localhost/frame.html' }]]),
      });
      expect(flags.filter((f) => f.kind === 'unloadGap').map((f) => f.recordIds)).toEqual([[event.id]]);
    });
  }
});
