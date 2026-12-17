import { createIdentity, hashEmail, newId, type DataLayerEvent, type Request } from '@tagreeve/core';
import { decodeRequest } from '@tagreeve/decoders';
import { expect, test } from 'vitest';
import { buildFlags } from './flags.ts';
import { REDACTED, Scrubber } from './gtm-scrub.ts';

const secret = 'pwfake-auth-0001';
const identity = createIdentity(1);

function req(url: string, over: Partial<Request> = {}): Request {
  return {
    type: 'request', id: newId('request'), runId: newId('run'), stepId: null, t: 1, method: 'GET', url,
    resourceType: 'fetch', frameUrl: null, initiator: null, headers: {}, postData: null, outcome: 'stubbed', ...over,
  };
}

const flagsFor = (requests: Request[]) =>
  buildFlags({
    runId: newId('run'), networkMode: 'stub', siteUrl: 'http://localhost:3000', requests, hits: [], identity, routedRequestIds: new Set(),
  });

test('the scan sees a value that the scrub later redacts whole, and the stored flag holds no secret', () => {
  const foreign = hashEmail('other@example.com').hex;
  const packed = Buffer.from(`gtm_auth=${secret}&em=${foreign}`).toString('base64');
  const url = `https://tracker.example.net/c?x=${encodeURIComponent(packed)}`;
  const flags = flagsFor([req(url)]);
  const real = flags.filter((f) => f.kind === 'possibleRealData');
  expect(real).toHaveLength(1);

  const stored = JSON.stringify(new Scrubber(secret).deep(flags));
  expect(stored).toContain('possibleRealData');
  expect(stored).not.toContain(secret);
  expect(stored).not.toContain(foreign);
  expect(new Scrubber(secret).url(url)).toBe(`https://tracker.example.net/c?x=${REDACTED}`);
});

test('no identity means no possibleRealData flags, and the identity own values are not flagged', () => {
  const own = req(`https://tracker.example.net/c?em=${hashEmail(identity.email).hex}`);
  expect(flagsFor([own]).filter((f) => f.kind === 'possibleRealData')).toEqual([]);
  const foreign = req(`https://tracker.example.net/c?em=${hashEmail('other@example.com').hex}`);
  const without = buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: 'http://localhost:3000', requests: [foreign], hits: [], routedRequestIds: new Set() });
  expect(without.filter((f) => f.kind === 'possibleRealData')).toEqual([]);
});

test('a push with a foreign email gives one possibleRealDataPush flag and no possibleRealData flag', () => {
  const foreign = 'fake.person@example.test';
  const event: DataLayerEvent = {
    type: 'dataLayerEvent', id: 'dle_P1' as DataLayerEvent['id'], runId: newId('run'), stepId: 'stp_S1' as DataLayerEvent['stepId'], t: 1, event: 'purchase', gtmUniqueEventId: null,
    args: [{ event: 'purchase', contact: foreign }], isConsentCommand: false,
  };
  expect(JSON.stringify(event.args)).toContain(foreign);
  const flags = buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: 'http://localhost:3000', requests: [], hits: [], identity, dataLayerEvents: [event], routedRequestIds: new Set() });
  expect(flags.map((f) => f.kind)).toEqual(['possibleRealDataPush']);
  expect(flags[0]!.recordIds).toEqual([event.id, event.stepId]);
  expect(JSON.stringify(flags)).not.toContain(foreign);
});

test('a push does not change the possibleRealData request flags', () => {
  const hash = 'ab12cd34'.repeat(8);
  const requests = ['req_A', 'req_B'].map((id) => req(`https://tracker.example.net/c?uid=${hash}`, { id: id as Request['id'] }));
  const event: DataLayerEvent = {
    type: 'dataLayerEvent', id: 'dle_P1' as DataLayerEvent['id'], runId: newId('run'), stepId: 'stp_S1' as DataLayerEvent['stepId'], t: 1, event: null, gtmUniqueEventId: null,
    args: [{ customer_hash: hash }], isConsentCommand: false,
  };
  const build = (dataLayerEvents: DataLayerEvent[]) =>
    buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: 'http://localhost:3000', requests, hits: [], identity, dataLayerEvents, routedRequestIds: new Set() });
  const requestKinds = (flags: ReturnType<typeof build>) => flags.filter((f) => f.kind === 'possibleRealData');
  expect(requestKinds(build([]))).toEqual([]);
  expect(requestKinds(build([event]))).toEqual([]);
});

const FORM = `ob3_plugin-set_${hashEmail('pw-hex.user@example.test').hex}`;

test.each([FORM, FORM.toUpperCase()])('the gateway plugin event ID gives no possibleRealData flag in a meta or gateway request', (value) => {
  const multipart = `--XB\r\nContent-Disposition: form-data; name="id"\r\n\r\n100000000000001\r\n--XB\r\nContent-Disposition: form-data; name="eid"\r\n\r\n${value}\r\n--XB--\r\n`;
  const requests = [
    req(`https://www.facebook.com/tr/?id=100000000000001&ev=PageView&eid=${value}`, { resourceType: 'image' }),
    req('https://www.facebook.com/tr/', { method: 'POST', postData: `id=100000000000001&ev=PageView&eid=${value}` }),
    req('https://www.facebook.com/tr/', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=XB' }, postData: multipart }),
    req('https://gateway.example/events', { method: 'POST', headers: { 'content-type': 'application/json' }, postData: JSON.stringify({ 'fb.pixel_id': '100000000000001', event_name: 'PageView', event_id: value }) }),
  ];
  const hits = requests.flatMap((r) => decodeRequest(r));
  for (const r of requests) expect(`${r.url}${r.postData ?? ''}`).toContain(value);
  expect(hits.map((h) => h.vendor)).toEqual(['meta', 'meta', 'meta', 'meta-gateway']);
  const flags = buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: 'http://localhost:3000', requests, hits, identity, routedRequestIds: new Set() });
  expect(flags.filter((f) => f.kind === 'possibleRealData')).toEqual([]);
});

test('the plugin event ID form in a dataLayer push is still reported', () => {
  const event: DataLayerEvent = {
    type: 'dataLayerEvent', id: 'dle_P1' as DataLayerEvent['id'], runId: newId('run'), stepId: 'stp_S1' as DataLayerEvent['stepId'], t: 1, event: 'purchase', gtmUniqueEventId: null,
    args: [{ event: 'purchase', eid: FORM, event_id: FORM }], isConsentCommand: false,
  };
  expect(JSON.stringify(event.args)).toContain(FORM);
  const flags = buildFlags({ runId: newId('run'), networkMode: 'stub', siteUrl: 'http://localhost:3000', requests: [], hits: [], identity, dataLayerEvents: [event], routedRequestIds: new Set() });
  expect(flags.map((f) => f.kind)).toEqual(['possibleRealDataPush']);
});
