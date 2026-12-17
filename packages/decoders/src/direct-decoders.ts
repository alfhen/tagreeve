import type { Decoder } from './decoder.ts';
import { ga4 } from './ga4.ts';
import { googleAds } from './google-ads.ts';
import { meta } from './meta.ts';
import { metaCapi } from './meta-capi.ts';
import { metaGateway } from './meta-gateway.ts';
import { metaSgtm } from './meta-sgtm.ts';
import { pinterest } from './pinterest.ts';
import { pinterestCapi } from './pinterest-capi.ts';
import { sgtmDataClient } from './sgtm-data-client.ts';

/** A function, not a constant: ga4.ts imports the loader, which imports this file, so the list is built on first use. */
export function directDecoders(): readonly Decoder[] {
  return [ga4, meta, metaCapi, metaGateway, metaSgtm, pinterest, pinterestCapi, googleAds, sgtmDataClient];
}
