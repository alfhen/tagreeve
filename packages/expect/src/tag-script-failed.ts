import { isServerHostUrl, type Request, type Response } from '@tagreeve/core';
import { isValueSegment, maskValuePath, trackerList, vendorsOfHost } from '@tagreeve/decoders';

export interface TagScriptFailed {
  pass: boolean;
  evidence: string[];
  message: string;
}

const MASK = '(other)';
const PLAIN_EXTENSION = /^(.+)(\.[a-z]{1,5})$/;

const VALUE_CHARS = /[@=]|%[0-9a-fA-F]{2}/;

/**
 * A file name for the message. When the name, its stem or any dot-separated part of the stem reads as a value, the whole
 * name shows as `(other)`. Only a plain extension of up to five lowercase letters survives that mask, and not when the
 * name holds `@`, `=` or a percent escape, because such a name is a value through its suffix too.
 */
function maskFileName(name: string): string {
  const plain = PLAIN_EXTENSION.exec(name);
  const stem = plain ? plain[1]! : name;
  const marked = VALUE_CHARS.test(name);
  if (!marked && !isValueSegment(name) && !isValueSegment(stem) && !stem.split('.').some(isValueSegment)) return name;
  return plain && !marked ? `${MASK}${plain[2]}` : MASK;
}

function maskedPath(pathname: string): string {
  const cut = pathname.lastIndexOf('/');
  return `${maskValuePath(pathname.slice(0, cut + 1), MASK)}${maskFileName(pathname.slice(cut + 1))}`;
}

const BLOCKED = 'net::ERR_BLOCKED_BY_ORB';
const HOST_CAP = 5;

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
 * status of 400 or more, or when Chromium blocked the load (`net::ERR_BLOCKED_BY_ORB`), which leaves no response. A stubbed
 * request is never counted. No result when the run loaded no such script.
 * The message names host, masked path, status and count, never a query.
 */
export function tagScriptFailed(requests: readonly Request[], responses: readonly Response[], serverHosts: readonly string[]): TagScriptFailed | undefined {
  const statusOf = new Map<string, number>();
  for (const r of responses) statusOf.set(r.requestId, Math.max(statusOf.get(r.requestId) ?? 0, r.status));
  let loaded = 0;
  const groups = new Map<string, { count: number }>();
  const hosts = new Map<string, number>();
  let anyBlocked = false;
  const evidence: string[] = [];
  for (const request of requests) {
    if (request.outcome === 'stubbed') continue;
    const url = scriptHost(request, serverHosts);
    const status = statusOf.get(request.id);
    const blocked = status === undefined && request.outcome === 'failed' && request.failure === BLOCKED;
    if (!url || (status === undefined && !blocked)) continue;
    loaded++;
    const host = url.hostname.toLowerCase();
    hosts.set(host, (hosts.get(host) ?? 0) + 1);
    if (status !== undefined && status < 400) continue;
    evidence.push(request.id);
    if (blocked) anyBlocked = true;
    const label = `${host}${maskedPath(url.pathname)} ${status === undefined ? 'blocked by the browser, status unknown' : status}`;
    const group = groups.get(label) ?? { count: 0 };
    group.count++;
    groups.set(label, group);
  }
  if (loaded === 0) return undefined;
  if (evidence.length === 0) {
    const named = [...hosts].sort((a, b) => b[1] - a[1]);
    const clauses = named.slice(0, HOST_CAP).map(([host, count]) => `${host} x${count}`);
    const more = named.length - HOST_CAP;
    if (more > 0) clauses.push(`and ${more} more host${more === 1 ? '' : 's'}`);
    return { pass: true, evidence: [], message: `All ${loaded} tag script load${loaded === 1 ? '' : 's'} answered: ${clauses.join(', ')}.`};
  }
  const clauses = [...groups].map(([label, { count }]) => `${label} x${count}`);
  const verb = anyBlocked ? 'failed to load' : 'answered an error';
  return {
    pass: false,
    evidence,
    message: `${evidence.length} tag script load${evidence.length === 1 ? '' : 's'} ${verb}: ${clauses.join(', ')}.`,
  };
}
