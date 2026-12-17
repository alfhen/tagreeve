import type { Hit, Request } from '@tagreeve/core';
import { clickIdsOf, type ClickIds } from '@tagreeve/decoders';
import { contextLabel } from './id-handover.ts';

export interface ClickIdHandover {
  pass: boolean;
  evidence: string[];
  message: string;
}

const NAMES = ['gclid', 'fbc', 'fbp'] as const;
const VENDORS = new Set(['ga4', 'google-ads', 'meta', 'meta-capi', 'meta-gateway', 'meta-sgtm']);
const MAX_LISTED = 3;

const FBC_FORM = /^fb\.\d+\.\d+\.(.+)$/s;

/** Meta builds fbc as `fb.<index>.<time>.<fbclid>`, so two contexts that build it from one fbclid at different times send one click. Compares the fbclid part when the value has that form, and the whole string otherwise. The prefix keeps a whole string from matching an fbclid part. */
const compareKey = (name: string, value: string): string => {
  const fbclid = name === 'fbc' ? FBC_FORM.exec(value)?.[1] : undefined;
  return fbclid === undefined ? `w:${value}` : `c:${fbclid}`;
};

interface HitContext {
  label: string;
  values: Set<string>;
  hitIds: string[];
}

const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** `hits` must hold browser hits only. Compares each click ID by name, across vendors, between the contexts that sent it. Leaves out a hit whose own ads consent is denied and a request with no frame. Undefined when no click ID was sent. Never keeps an ID value in its result. */
export function clickIdHandover(hits: readonly Hit[], requests: ReadonlyMap<string, Request>): ClickIdHandover | undefined {
  const byRequest = new Map<string, Hit[]>();
  for (const hit of hits) {
    if (!VENDORS.has(hit.vendor)) continue;
    byRequest.set(hit.requestId, [...(byRequest.get(hit.requestId) ?? []), hit]);
  }

  const byName = new Map<string, Map<string, HitContext>>();
  for (const [requestId, group] of byRequest) {
    const req = requests.get(requestId);
    if (!req?.frame) continue;
    const entries = clickIdsOf(req);
    group.forEach((hit, i) => {
      if (hit.consent.ads === 'denied') return;
      for (const name of NAMES) {
        const value = (entries[i] as ClickIds | undefined)?.[name];
        if (!value) continue;
        const label = contextLabel(req, hit);
        const contexts = byName.get(name) ?? new Map<string, HitContext>();
        const context = contexts.get(label) ?? { label, values: new Set<string>(), hitIds: [] };
        context.values.add(compareKey(name, value));
        context.hitIds.push(hit.id);
        contexts.set(label, context);
        byName.set(name, contexts);
      }
    });
  }
  if (byName.size === 0) return undefined;

  const problems: string[] = [];
  const evidence = new Set<string>();
  const compared: string[] = [];
  const oneContext: string[] = [];
  for (const name of NAMES) {
    const contexts = [...(byName.get(name)?.values() ?? [])];
    if (contexts.length === 0) continue;
    if (contexts.length === 1) {
      oneContext.push(name);
      continue;
    }
    compared.push(name);
    for (let i = 0; i < contexts.length; i++) {
      for (let j = i + 1; j < contexts.length; j++) {
        const a = contexts[i]!;
        const b = contexts[j]!;
        if ([...a.values].some((v) => b.values.has(v))) continue;
        problems.push(`${name} differs between ${a.label} and ${b.label}`);
        for (const id of [...a.hitIds, ...b.hitIds]) evidence.add(id);
      }
    }
  }

  if (problems.length > 0) {
    const more = problems.length > MAX_LISTED ? `; and ${problems.length - MAX_LISTED} more` : '';
    return {
      pass: false,
      evidence: [...evidence],
      message: `Expected click IDs to carry over between contexts, found ${problems.length} difference${problems.length === 1 ? '' : 's'}: ${problems.slice(0, MAX_LISTED).join('; ')}${more}.`,
    };
  }
  const seen = (names: readonly string[]) => `${list(names)} ${names.length === 1 ? 'was' : 'were each'} seen in one context only`;
  const message =
    compared.length === 0
      ? `${seen(oneContext)}, so the click ID handover was not judged.`
      : `Expected click IDs to carry over between contexts, found no difference in ${list(compared)}.${oneContext.length > 0 ? ` ${seen(oneContext)} and not judged.` : ''}`;
  return { pass: true, evidence: [], message };
}
