import { isServerHostUrl, type Request, type Response } from '@tagreeve/core';
import { isValueSegment, maskValuePath, trackerList, vendorsOfHost } from '@tagreeve/decoders';

export interface TagScriptFailed {
  pass: boolean;
  evidence: string[];
  message: string;
}

const MASK = '(other)';
const PLAIN_EXTENSION = /^(.+)(\.[a-z]{1,5})$/;

/**
 * A file name for the message. Each dot-separated part that reads as a value shows as `(other)`; a name with `@` or a
 * percent escape, or a stem whose parts are plain but that reads as a value whole (a phone split on dots), is masked as a whole. Only a plain
 * extension of up to five lowercase letters survives a mask; with any other suffix, a value-like part masks the whole name.
 */
function maskFileName(name: string): string {
  if (name.includes('@') || /%[0-9a-fA-F]{2}/.test(name)) return MASK;
  const plain = PLAIN_EXTENSION.exec(name);
  const stem = plain ? plain[1]! : name;
  const extension = plain ? plain[2]! : '';
  const parts = stem.split('.').map((part) => (isValueSegment(part) ? MASK : part));
  if (!parts.includes(MASK) && isValueSegment(stem)) return `${MASK}${extension}`;
  if (!plain && parts.includes(MASK)) return MASK;
  return `${parts.join('.')}${extension}`;
}

function maskedPath(pathname: string): string {
  const cut = pathname.lastIndexOf('/');
  return `${maskValuePath(pathname.slice(0, cut + 1), MASK)}${maskFileName(pathname.slice(cut + 1))}`;
}

function scriptHost(request: Request, serverHosts: readonly string[]): URL | undefined {
  if (request.captured !== undefined || request.resourceType !== 'script') return undefined;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return undefined;
  }
  if (!/^https?:$/.test(url.protocol)) return undefined;
  return isServerHostUrl(request.url, serverHosts) || vendorsOfHost(url.hostname, trackerList).length > 0 ? url : undefined;
}

/**
 * Warns when a script loaded from a `serverHosts` host or a vendor host of the built-in catalog was answered with a
 * status of 400 or more. A request with no response is `vendorHostBlocked`'s. No result when the run loaded no such
 * script. The message names host, masked path, status and count, never a query.
 */
export function tagScriptFailed(requests: readonly Request[], responses: readonly Response[], serverHosts: readonly string[]): TagScriptFailed | undefined {
  const statusOf = new Map<string, number>();
  for (const r of responses) statusOf.set(r.requestId, Math.max(statusOf.get(r.requestId) ?? 0, r.status));
  let loaded = 0;
  const groups = new Map<string, { count: number }>();
  const evidence: string[] = [];
  for (const request of requests) {
    const url = scriptHost(request, serverHosts);
    const status = statusOf.get(request.id);
    if (!url || status === undefined) continue;
    loaded++;
    if (status < 400) continue;
    evidence.push(request.id);
    const label = `${url.hostname.toLowerCase()}${maskedPath(url.pathname)} ${status}`;
    const group = groups.get(label) ?? { count: 0 };
    group.count++;
    groups.set(label, group);
  }
  if (loaded === 0) return undefined;
  if (evidence.length === 0) return { pass: true, evidence: [], message: `All ${loaded} tag script load${loaded === 1 ? '' : 's'} from vendor and server hosts answered.` };
  const clauses = [...groups].map(([label, { count }]) => `${label} x${count}`);
  return {
    pass: false,
    evidence,
    message: `${evidence.length} tag script load${evidence.length === 1 ? '' : 's'} answered an error: ${clauses.join(', ')}.`,
  };
}
