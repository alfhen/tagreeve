import type { Request } from '@tagreeve/core';
import { ga4ClickIds } from './ga4.ts';
import { googleAdsClickIds } from './google-ads.ts';
import { metaClickIds } from './meta.ts';
import { metaCapiClickIds } from './meta-capi.ts';
import { metaGatewayClickIds } from './meta-gateway.ts';
import { metaSgtmClickIds } from './meta-sgtm.ts';
import { unwrapStapeLoader } from './stape-custom-loader.ts';

/** The click IDs one hit sent, in memory only. `Hit.ids` keeps presence. */
export interface ClickIds {
  gclid?: string;
  fbp?: string;
  fbc?: string;
}

/** The click IDs of each hit `decode` returns for `req`, in the same order. Empty when `req` is of no vendor that sends them. */
export function clickIdsOf(req: Request): ClickIds[] {
  const real = unwrapStapeLoader(req);
  for (const r of real ? [req, real] : [req]) {
    const found = [ga4ClickIds, googleAdsClickIds, metaClickIds, metaCapiClickIds, metaGatewayClickIds, metaSgtmClickIds].map((read) => read(r)).find((entries) => entries.length > 0);
    if (found) return found;
  }
  return [];
}
