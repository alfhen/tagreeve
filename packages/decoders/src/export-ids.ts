import type { Hit, Request } from '@tagreeve/core';
import { ga4ClickIds, ga4HitIds } from './ga4.ts';
import { googleAdsHitIds } from './google-ads.ts';
import { metaClickIds } from './meta.ts';
import { metaCapiClickIds } from './meta-capi.ts';
import { metaGatewayClickIds } from './meta-gateway.ts';
import { metaSgtmClickIds } from './meta-sgtm.ts';
import { sgtmDataClientHitIds } from './sgtm-data-client.ts';
import { unwrapStapeLoader } from './stape-custom-loader.ts';

/** The IDs `run --identity-out` writes for each vendor, and nothing else. Hashed user data is not listed: the file's identity block holds the hashes. */
export const EXPORT_IDS: Readonly<Record<string, readonly string[]>> = {
  ga4: ['client_id', 'user_id', 'gclid', 'event_id'],
  sgtm: ['client_id', 'user_id'],
  'google-ads': ['gclid', 'gbraid', 'wbraid', 'user_id', 'event_id'],
  meta: ['fbp', 'fbc', 'event_id'],
  'meta-capi': ['fbp', 'fbc', 'event_id'],
  'meta-gateway': ['fbp', 'fbc', 'event_id'],
  'meta-sgtm': ['fbp', 'fbc', 'event_id'],
  pinterest: ['event_id'],
  'pinterest-capi': ['event_id'],
};

/** The name each vendor's decoder gives the event ID in `Hit.params`. */
const EVENT_ID_PARAM: Readonly<Record<string, string>> = {
  ga4: 'event_id',
  'google-ads': 'event_id',
  meta: 'eid',
  'meta-capi': 'eventId',
  'meta-gateway': 'event_id',
  'meta-sgtm': 'event_id',
  pinterest: 'eventId',
  'pinterest-capi': 'eventId',
};

type Values = object;

/** Runs `read` on the request, then on the real request behind a Stape loader, as `clickIdsOf` does. */
function readOwn(req: Request, read: (r: Request) => Values[]): Values[] {
  const direct = read(req);
  if (direct.length > 0) return direct;
  const real = unwrapStapeLoader(req);
  return real ? read(real) : [];
}

function readers(vendor: string, req: Request): Values[] {
  switch (vendor) {
    case 'ga4':
      return readOwn(req, (r) => {
        const own = ga4HitIds(r);
        return ga4ClickIds(r).map((click, i) => ({ client_id: own[i]?.cid, user_id: own[i]?.uid, gclid: click.gclid }));
      });
    case 'sgtm':
      return sgtmDataClientHitIds(req);
    case 'google-ads':
      return googleAdsHitIds(req);
    case 'meta':
      return readOwn(req, metaClickIds);
    case 'meta-capi':
      return readOwn(req, metaCapiClickIds);
    case 'meta-gateway':
      return readOwn(req, metaGatewayClickIds);
    case 'meta-sgtm':
      return readOwn(req, metaSgtmClickIds);
    default:
      return [];
  }
}

/**
 * The listed IDs of each hit in `hits`, in the same order. `hits` are the hits one request produced, as `decodeRequest`
 * returned them. Each entry holds only the names of the vendor's `EXPORT_IDS` row that the hit sent, each with one
 * string value. The event ID is the one the decoder put in the hit; the other IDs are the decoder's per-hit readers.
 * Never keeps a value beyond the result.
 */
export function exportIdsOf(req: Request, hits: readonly Hit[]): Record<string, string>[] {
  const position = new Map<string, number>();
  const cache = new Map<string, Values[]>();
  return hits.map((hit) => {
    const index = position.get(hit.vendor) ?? 0;
    position.set(hit.vendor, index + 1);
    const table = EXPORT_IDS[hit.vendor] ?? [];
    if (!cache.has(hit.vendor)) cache.set(hit.vendor, readers(hit.vendor, req));
    const read = (cache.get(hit.vendor)![index] ?? {}) as Record<string, string | undefined>;
    const eventId = EVENT_ID_PARAM[hit.vendor] ? hit.params[EVENT_ID_PARAM[hit.vendor]!] : undefined;
    const out: Record<string, string> = {};
    for (const name of table) {
      const value = name === 'event_id' ? (read.event_id ?? eventId) : read[name];
      if (value) out[name] = value;
    }
    return out;
  });
}
