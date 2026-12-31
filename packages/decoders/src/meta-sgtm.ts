import type { Hit, Request } from '@tagreeve/core';
import { defaultHitId, type Decoder, type NewHitId } from './decoder.ts';
import type { ClickIds } from './click-ids.ts';
import { encodedQueryValues } from './encoded-query.ts';
import { bodyComplete, bodyEntries, jsonEntries, queryEntries, withFields, type FieldEntry } from './fields.ts';
import { META_SGTM_PERSONAL_NAMES } from './identifiers.ts';
import { PAGE_FIELDS } from './page-fields.ts';

type Json = Record<string, unknown>;

/** Fields every `meta-sgtm` hit carries besides the event. A name may use `*` as a glob. */
export const META_SGTM_BODY_ONLY_IGNORE: readonly string[] = ['user_agent', 'meta_data.ad_storage', 'meta_data.ad_user_data'];

const PIXEL_ID = /^\d{6,20}$/;
const PAYLOAD_PARAM = 'a';

function isObject(v: unknown): v is Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

interface Parsed {
  url: URL;
  payload: Json;
  meta: Json;
}

/**
 * A Meta web tag that sends its event to a server container requests `<any path>/s?a=<base64 JSON>`. The JSON holds
 * `event_name`, `event_id`, `page_location` and a `meta_data` object with the pixel in `pixel_id`, and `_fbp` and `_fbc`.
 * This format comes from recorded requests. No public doc was found, so a request must pass every check below:
 * `/s` alone is a common path, such as a search page. The host and the method are not checked.
 */
function parse(req: Request): Parsed | undefined {
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return undefined;
  }
  if (url.pathname.split('/').pop() !== 's') return undefined;
  const value = encodedQueryValues(req.url).find((v) => v.name === PAYLOAD_PARAM && v.kind === 'json');
  if (!value) return undefined;
  let payload: unknown;
  try {
    payload = JSON.parse(value.text);
  } catch {
    return undefined;
  }
  if (!isObject(payload) || !str(payload.event_name) || !str(payload.event_id) || !isObject(payload.meta_data)) return undefined;
  const pixel = payload.meta_data.pixel_id;
  if (typeof pixel !== 'string' || !PIXEL_ID.test(pixel)) return undefined;
  return { url, payload, meta: payload.meta_data };
}

/** The `_fbp` and `_fbc` of the hit `decode` returns for `req`. */
export function metaSgtmClickIds(req: Request): ClickIds[] {
  const parsed = parse(req);
  return parsed ? [{ fbp: str(parsed.meta._fbp), fbc: str(parsed.meta._fbc) }] : [];
}

/** The `event_id` of the hit `decode` returns for `req`. */
export function metaSgtmEventIds(req: Request): (string | undefined)[] {
  const parsed = parse(req);
  return parsed ? [str(parsed.payload.event_id)] : [];
}

export const metaSgtm: Decoder = {
  name: 'meta-sgtm',
  match: (req) => parse(req) !== undefined,
  isCollectionEndpoint: (req) => parse(req) !== undefined,
  decode(req: Request, newHitId: NewHitId = defaultHitId): Hit[] {
    const parsed = parse(req);
    if (!parsed) return [];
    const { url, payload, meta } = parsed;
    const ids: Hit['ids'] = { event_id: true };
    if (str(meta._fbp)) ids.fbp = true;
    if (str(meta._fbc)) ids.fbc = true;
    const posted = req.method === 'POST' ? bodyEntries(req) : { entries: [], parsed: true };
    let payloadFields: FieldEntry[] = [];
    let payloadRead = true;
    try {
      payloadFields = jsonEntries(payload).map((e) => {
        const v = payload[e.name];
        return META_SGTM_PERSONAL_NAMES.includes(e.name) && typeof v === 'string' && v.trim() !== '' ? { ...e, identifier: true } : e;
      });
    } catch {
      // nesting deep enough to exhaust the stack: keep the hit, and say its fields are not complete
      payloadRead = false;
    }
    const others = [...url.searchParams].filter(([name]) => name !== PAYLOAD_PARAM);
    return [
      withFields({
        type: 'hit',
        id: newHitId(),
        runId: req.runId,
        stepId: req.stepId,
        requestId: req.id,
        t: req.t,
        vendor: 'meta-sgtm',
        event: str(payload.event_name) ?? null,
        consent: { ads: 'unknown', analytics: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown', raw: {} },
        ids,
        page: str(payload[PAGE_FIELDS['meta-sgtm'].page[0]]) ?? null,
        transport: req.resourceType === 'ping' ? 'beacon' : req.resourceType,
        params: { pixel_id: meta.pixel_id as string, event_id: payload.event_id as string },
      }, [...payloadFields, ...queryEntries(others), ...posted.entries], bodyComplete(req) && posted.parsed && payloadRead),
    ];
  },
};
