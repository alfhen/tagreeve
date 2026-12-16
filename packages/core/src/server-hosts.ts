import { isLibraryLoadPath } from './library.ts';
import type { Request } from './records.ts';

/** A pattern is an exact host or `*.domain`, which matches any subdomain of `domain` but not `domain` itself. */
export function hostMatches(host: string, patterns: readonly string[]): boolean {
  const h = host.toLowerCase();
  return patterns.some((pattern) => {
    const p = pattern.toLowerCase();
    return p.startsWith('*.') ? h.endsWith(p.slice(1)) : h === p;
  });
}

export const LOAD_RESOURCE_TYPES: ReadonlySet<string> = new Set(['script', 'stylesheet', 'font', 'document']);

export const bareHost = (h: string) => h.replace(/^\[|\]$/g, '');

const MAX_PREFIX_SEGMENTS = 4;
const PREFIX_SEGMENT = /^[A-Za-z0-9._~-]+$/;

/** A `serverHosts` entry split into its host pattern and its optional path prefix, such as `/a/b`. */
export interface ServerHostEntry {
  host: string;
  prefix?: string;
}

/** Splits an entry at its first `/`. Returns undefined for an empty host or a prefix that is not 1 to 4 plain segments. The host part is not checked here. */
export function parseServerHostEntry(entry: string): ServerHostEntry | undefined {
  const slash = entry.indexOf('/');
  if (slash === -1) return entry === '' ? undefined : { host: entry };
  const host = entry.slice(0, slash);
  const segments = entry.slice(slash + 1).split('/');
  if (host === '' || segments.length > MAX_PREFIX_SEGMENTS) return undefined;
  if (!segments.every((seg) => PREFIX_SEGMENT.test(seg) && seg !== '.' && seg !== '..')) return undefined;
  return { host, prefix: `/${segments.join('/')}` };
}

/** The host part of an entry, or the entry itself when it does not parse. Callers that look at hosts only use this. */
export function serverHostOf(entry: string): string {
  return parseServerHostEntry(entry)?.host ?? entry;
}

/**
 * The entry of `serverHosts` that the URL matches, or undefined. The host matches case-blind and without IPv6 brackets.
 * A prefix matches the path when it equals it or continues it after a slash, case-sensitive. The longest prefix wins, and a bare entry has none.
 */
export function serverHostEntryFor(url: string, serverHosts: readonly string[]): ServerHostEntry | undefined {
  let live: URL;
  try {
    live = new URL(url);
  } catch {
    return undefined;
  }
  const host = bareHost(live.hostname);
  let best: ServerHostEntry | undefined;
  for (const raw of serverHosts) {
    const entry = parseServerHostEntry(raw);
    if (!entry || !hostMatches(host, [bareHost(entry.host)])) continue;
    const { prefix } = entry;
    if (prefix !== undefined && live.pathname !== prefix && !live.pathname.startsWith(`${prefix}/`)) continue;
    if (best === undefined || (prefix?.length ?? 0) > (best.prefix?.length ?? 0)) best = entry;
  }
  return best;
}

/** True when the URL is on a host of `serverHosts` and, for an entry with a prefix, under it. An unparsable URL is on none. */
export function isServerHostUrl(url: string, serverHosts: readonly string[]): boolean {
  return serverHostEntryFor(url, serverHosts) !== undefined;
}

/**
 * A request to a `serverHosts` host that the local server container answers under `--server-container`:
 * everything except library loads and script, stylesheet, font and document loads. It does not ask the decoders,
 * because a first-party container often uses paths that none of them knows.
 */
export function isServerContainerRequest(req: Pick<Request, 'url' | 'resourceType'>, serverHosts: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(url.protocol) || !isServerHostUrl(req.url, serverHosts)) return false;
  return !isLibraryLoadPath(url.pathname) && !LOAD_RESOURCE_TYPES.has(req.resourceType);
}
