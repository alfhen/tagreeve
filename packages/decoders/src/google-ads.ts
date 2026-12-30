import type { Hit, Request } from '@tagreeve/core';
import { PAGE_FIELDS } from './page-fields.ts';
import { defaultHitId, type Decoder, type NewHitId } from './decoder.ts';
import { bodyComplete, queryEntries, withFields } from './fields.ts';
import { decodeGa4Consent } from './ga4.ts';
import type { ClickIds } from './click-ids.ts';

const ADS_HOSTS = ['googleadservices.com', 'doubleclick.net', 'google.com', 'googlesyndication.com'];

const PINGS = [
  /^\/pagead\/(?:viewthrough)?conversion\/(\w+)\/?$/,
  /^\/pagead\/1p-conversion\/(\w+)\/?$/,
  /^\/pagead\/1p-user-list\/(\w+)\/?$/,
  /^\/rmkt\/collect\/(\w+)(?:\/\w+)?\/?$/,
  /^\/ccm\/(?:s\/)?collect\/?$/,
];

const REMARKETING = /^\/(?:pagead\/(?:viewthroughconversion|1p-user-list)|rmkt\/collect|ccm\/(?:s\/)?collect)(?:\/|$)/;

const GOOGLE_REGIONAL = /^(?:[a-z0-9-]+\.)*google\.(?:com?\.)?[a-z]{2}$/;

function hostMatches(host: string): boolean {
  return GOOGLE_REGIONAL.test(host) || ADS_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

function pingPath(req: Request): { url: URL; id: string | undefined } | undefined {
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return undefined;
  }
  if (!hostMatches(url.hostname)) return undefined;
  for (const re of PINGS) {
    const m = re.exec(url.pathname);
    if (m) return { url, id: m[1] };
  }
  return undefined;
}

function pingParams(req: Request, url: URL): URLSearchParams {
  const p = new URLSearchParams(url.search);
  if (req.method === 'POST' && req.postData) {
    for (const [k, v] of new URLSearchParams(req.postData)) p.set(k, v);
  }
  return p;
}

/** The `gclid` of the one hit `decode` returns for `req`. `gbraid` and `wbraid` are not read. The name `gclid` comes from auto-tagging (https://support.google.com/google-ads/answer/3095550). Google does not document `gclid` as a field of the request. */
export function googleAdsClickIds(req: Request): ClickIds[] {
  const ping = pingPath(req);
  return ping ? [{ gclid: pingParams(req, ping.url).get('gclid') || undefined }] : [];
}

export interface GoogleAdsHitIds {
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  user_id?: string;
  /** `ep.event_id` only, not `epn.event_id`. */
  event_id?: string;
}

/** The click IDs and user ID of the one hit `decode` returns for `req`, read as `decode` reads them. */
export function googleAdsHitIds(req: Request): GoogleAdsHitIds[] {
  const ping = pingPath(req);
  if (!ping) return [];
  const p = pingParams(req, ping.url);
  return [{ gclid: p.get('gclid') || undefined, gbraid: p.get('gbraid') || undefined, wbraid: p.get('wbraid') || undefined, user_id: (p.get('userId') ?? p.get('uid')) || undefined, event_id: p.get('ep.event_id') || undefined }];
}

const isAdsPing = (req: Request): boolean => pingPath(req) !== undefined;

function isGtmBeacon(req: Request): boolean {
  try {
    const url = new URL(req.url);
    return url.hostname === 'www.googletagmanager.com' && url.pathname === '/td';
  } catch {
    return false;
  }
}

export const googleAds: Decoder = {
  name: 'google-ads',
  match: isAdsPing,
  isCollectionEndpoint: (req) => isAdsPing(req) || isGtmBeacon(req),
  decode(req: Request, newHitId: NewHitId = defaultHitId): Hit[] {
    const ping = pingPath(req);
    if (!ping) return [];
    const p = pingParams(req, ping.url);
    const ids: Hit['ids'] = {};
    for (const key of ['gclid', 'gbraid', 'wbraid']) if (p.get(key)) ids[key] = true;
    const params: Record<string, string> = {};
    const conversionId =
      ping.id ?? p.get('tid')?.replace(/^AW-/, '') ?? /AW-(\d+)/.exec(p.get('gtm') ?? '')?.[1];
    if (conversionId) params.conversionId = conversionId;
    for (const [from, to] of [
      ['label', 'label'],
      ['value', 'value'],
      ['currency_code', 'currency'],
    ] as const) {
      const v = p.get(from);
      if (v) params[to] = v;
    }
    if (p.get('userId') ?? p.get('uid')) ids.user_id = true;
    const oid = p.get('oid');
    if (oid) params.transaction_id = oid;
    for (const [k, v] of p) {
      const name = k.startsWith('ep.') ? k.slice(3) : k.startsWith('epn.') ? k.slice(4) : undefined;
      if (name && name !== 'conversionId') params[name] = v;
    }
    return [
      withFields({
        type: 'hit',
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: 'google-ads',
        event: p.get('en') ?? (REMARKETING.test(ping.url.pathname) ? 'remarketing' : 'conversion'),
        consent: decodeGa4Consent(p),
        ids,
        page: p.get(PAGE_FIELDS['google-ads'].page[0]) ?? p.get(PAGE_FIELDS['google-ads'].page[1]),
        transport: req.resourceType === 'ping' ? 'beacon' : req.resourceType,
        params,
      }, queryEntries(p), bodyComplete(req)),
    ];
  },
};
