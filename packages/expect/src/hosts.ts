import { hostMatches } from '@tagreeve/core';
import { trackerList } from '@tagreeve/decoders';
import { getDomain, getPublicSuffix } from 'tldts';

export { hostMatches };

const HOST_PATTERN = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

export function isHostPattern(value: unknown): value is string {
  return typeof value === 'string' && HOST_PATTERN.test(value);
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Shared hosting suffixes that the Public Suffix List lacks. */
const EXTRA_SHARED_SUFFIXES = new Set(['wordpress.com']);

/** A suffix, or the parent of a wildcard suffix rule, under which unrelated owners register names, by the Public Suffix List (private section included) or the local list. */
function isPublicSuffix(domain: string): boolean {
  if (EXTRA_SHARED_SUFFIXES.has(domain)) return true;
  const opts = { allowPrivateDomains: true };
  if (getPublicSuffix(domain, opts) === domain) return true;
  const child = `pw-probe.${domain}`;
  return getPublicSuffix(child, opts) === child;
}

const VENDOR_DOMAINS = [
  'google-analytics.com',
  'analytics.google.com',
  'googletagmanager.com',
  'doubleclick.net',
  'googleadservices.com',
  'googlesyndication.com',
  'google.com',
  'facebook.com',
  'facebook.net',
  'pinterest.com',
];

function bareDomain(pattern: string): string {
  return pattern.toLowerCase().replace(/^\*\./, '');
}

function sameOrBelow(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** First party by design 5.3: the site host, a listed host, or a host of the site's registrable domain. Hosts without one (IPs, localhost) match only exactly. */
export function isFirstPartyHost(host: string, siteHost: string, firstPartyHosts: readonly string[] = []): boolean {
  if (host === siteHost || hostMatches(host, firstPartyHosts)) return true;
  const domain = getDomain(siteHost, { allowPrivateDomains: true });
  return domain !== null && getDomain(host, { allowPrivateDomains: true }) === domain;
}

export function isLoopbackPattern(pattern: string): boolean {
  return LOOPBACK.has(pattern.toLowerCase());
}

export function isServerHostPattern(value: unknown): value is string {
  return isHostPattern(value) || (typeof value === 'string' && isLoopbackPattern(value));
}

/**
 * A `serverHosts` entry must name the server container's own host. A wildcard on a public suffix, and any host a
 * vendor or the tracker list owns, would pass vendor hits through while the run reports `server` mode.
 */
export function isSpecificServerHost(pattern: string): boolean {
  if (isLoopbackPattern(pattern)) return true;
  const domain = bareDomain(pattern);
  const wildcard = pattern.startsWith('*.');
  if (wildcard && isPublicSuffix(domain)) return false;
  const owned = [...VENDOR_DOMAINS, ...trackerList.map((entry) => bareDomain(entry.host))];
  return !owned.some((vendor) => sameOrBelow(domain, vendor) || (wildcard && sameOrBelow(vendor, domain)));
}
