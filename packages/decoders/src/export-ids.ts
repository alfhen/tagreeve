import type { Hit, Request } from '@tagreeve/core';
import { ga4ClickIds, ga4HitIds } from './ga4.ts';
import { googleAdsHitIds } from './google-ads.ts';
import { metaClickIds, metaEventIds } from './meta.ts';
import { metaCapiClickIds, metaCapiEventIds } from './meta-capi.ts';
import { metaGatewayClickIds, metaGatewayEventIds } from './meta-gateway.ts';
import { metaSgtmClickIds, metaSgtmEventIds } from './meta-sgtm.ts';
import { pinterestEventIds } from './pinterest.ts';
import { pinterestCapiEventIds } from './pinterest-capi.ts';
import { sgtmDataClientHitIds } from './sgtm-data-client.ts';
import { unwrapStapeLoader } from './stape-custom-loader.ts';

/** The IDs `run --identity-out` writes for each vendor, and nothing else. Hashed user data is not listed: the file's identity block holds the hashes. */
export const EXPORT_IDS: Readonly<Record<string, readonly string[]>> = {
  ga4: ['client_id', 'user_id', 'gclid', 'event_id'],
  sgtm: ['client_id', 'user_id', 'event_id'],
  'google-ads': ['gclid', 'gbraid', 'wbraid', 'user_id', 'event_id'],
  meta: ['fbp', 'fbc', 'event_id'],
  'meta-capi': ['fbp', 'fbc', 'event_id'],
  'meta-gateway': ['fbp', 'fbc', 'event_id'],
  'meta-sgtm': ['fbp', 'fbc', 'event_id'],
  pinterest: ['event_id'],
  'pinterest-capi': ['event_id'],
};

type Values = object;

/** Runs `read` on the request, then on the real request behind a Stape loader, which dispatches to every direct decoder. */
function readOwn<T>(req: Request, read: (r: Request) => T[]): T[] {
  const direct = read(req);
  if (direct.length > 0) return direct;
  const real = unwrapStapeLoader(req);
  return real ? read(real) : [];
}

const withEventIds = (entries: Values[], eventIds: (string | undefined)[]): Values[] => entries.map((entry, i) => ({ ...entry, event_id: eventIds[i] }));

function readers(vendor: string, req: Request): Values[] {
  switch (vendor) {
    case 'ga4': {
      const own = ga4HitIds(req);
      return ga4ClickIds(req).map((click, i) => ({ client_id: own[i]?.cid, user_id: own[i]?.uid, gclid: click.gclid, event_id: own[i]?.eventId }));
    }
    case 'sgtm':
      return sgtmDataClientHitIds(req);
    case 'google-ads':
      return readOwn(req, googleAdsHitIds);
    case 'meta':
      return readOwn(req, (r) => withEventIds(metaClickIds(r), metaEventIds(r)));
    case 'meta-capi':
      return readOwn(req, (r) => withEventIds(metaCapiClickIds(r), metaCapiEventIds(r)));
    case 'meta-gateway':
      return readOwn(req, (r) => withEventIds(metaGatewayClickIds(r), metaGatewayEventIds(r)));
    case 'meta-sgtm':
      return readOwn(req, (r) => withEventIds(metaSgtmClickIds(r), metaSgtmEventIds(r)));
    case 'pinterest':
      return readOwn(req, (r) => pinterestEventIds(r).map((event_id) => ({ event_id })));
    case 'pinterest-capi':
      return readOwn(req, (r) => pinterestCapiEventIds(r).map((event_id) => ({ event_id })));
    default:
      return [];
  }
}

/**
 * The listed IDs of each hit in `hits`, in the same order. `hits` are the hits one request produced, as `decodeRequest`
 * returned them. Each entry holds only the names of the vendor's `EXPORT_IDS` row that the hit sent, each with one
 * string value, read by the decoder's own per-hit reader. A vendor with no own row, such as a custom tracker, gives {}.
 */
export function exportIdsOf(req: Request, hits: readonly Hit[]): Record<string, string>[] {
  const position = new Map<string, number>();
  const cache = new Map<string, Values[]>();
  return hits.map((hit) => {
    const index = position.get(hit.vendor) ?? 0;
    position.set(hit.vendor, index + 1);
    if (!Object.hasOwn(EXPORT_IDS, hit.vendor)) return {};
    if (!cache.has(hit.vendor)) cache.set(hit.vendor, readers(hit.vendor, req));
    const read = (cache.get(hit.vendor)![index] ?? {}) as Record<string, string | undefined>;
    const out: Record<string, string> = {};
    for (const name of EXPORT_IDS[hit.vendor]!) if (read[name]) out[name] = read[name];
    return out;
  });
}
