import type { Hit, Request } from '@tagreeve/core';
import { defaultHitId, type Decoder, type NewHitId } from './decoder.ts';
import type { ClickIds } from './click-ids.ts';
import { bodyComplete, jsonEntries, withFields } from './fields.ts';
import { PAGE_FIELDS } from './page-fields.ts';

type Json = Record<string, unknown>;

/** Fields every gateway request carries besides the event. A name may use `*` as a glob. */
export const META_GATEWAY_BODY_ONLY_IGNORE: readonly string[] = ['website_context.*', 'smart_setup.*', 'event_meta_info.*'];

const PIXEL_ID = /^\d{6,20}$/;

function isObject(v: unknown): v is Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/**
 * A Conversions API Gateway request is a POST to `/events` with a JSON body, sent as `text/plain`, so the content type is not
 * checked. The pixel is the top-level key `fb.pixel_id` (a key with a dot in its name, not a nested path).
 * The gateway host is the site's own AWS name or a domain mapped to it, so the host is not checked either.
 * https://developers.facebook.com/documentation/ads-commerce/gateway-products/gateway-aws-ecs-express/architecture
 */
function gatewayBody(req: Request): Json | undefined {
  if (req.method.toUpperCase() !== 'POST' || !req.postData) return undefined;
  try {
    if (new URL(req.url).pathname !== '/events') return undefined;
    const body: unknown = JSON.parse(req.postData);
    if (!isObject(body)) return undefined;
    const pixel = body['fb.pixel_id'];
    return typeof pixel === 'string' && PIXEL_ID.test(pixel) && typeof body.event_name === 'string' ? body : undefined;
  } catch {
    return undefined;
  }
}

/** The `fb.fbp` and `fb.clickID` of the hit `decode` returns for `req`. */
export function metaGatewayClickIds(req: Request): ClickIds[] {
  const body = gatewayBody(req);
  return body ? [{ fbp: str(body['fb.fbp']), fbc: str(body['fb.clickID']) }] : [];
}

/** The `event_id` of the hit `decode` returns for `req`. */
export function metaGatewayEventIds(req: Request): (string | undefined)[] {
  const body = gatewayBody(req);
  return body ? [str(body.event_id)] : [];
}

export const metaGateway: Decoder = {
  name: 'meta-gateway',
  match: (req) => gatewayBody(req) !== undefined,
  isCollectionEndpoint: (req) => gatewayBody(req) !== undefined,
  decode(req: Request, newHitId: NewHitId = defaultHitId): Hit[] {
    const body = gatewayBody(req);
    if (!body) return [];
    const ids: Hit['ids'] = {};
    if (str(body['fb.fbp'])) ids.fbp = true;
    if (str(body['fb.clickID'])) ids.fbc = true;
    const params: Record<string, string> = { 'fb.pixel_id': body['fb.pixel_id'] as string };
    const eventId = str(body.event_id);
    if (eventId) {
      ids.event_id = true;
      params.event_id = eventId;
    }
    // Meta's `website_context` holds the page and referrer.
    const context = isObject(body.website_context) ? body.website_context : {};
    return [
      withFields({
        type: 'hit',
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: 'meta-gateway',
        event: str(body.event_name) ?? null,
        consent: { ads: 'unknown', analytics: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} },
        ids,
        page: str(context[PAGE_FIELDS['meta-gateway'].page[0]!.slice('website_context.'.length)]) ?? null,
        transport: req.resourceType === 'ping' ? 'beacon' : req.resourceType,
        params,
      }, jsonEntries(body), bodyComplete(req)),
    ];
  },
};
