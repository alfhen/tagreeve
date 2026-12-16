import { hostMatches } from '@tagreeve/core';
import type { TrackerEntry } from './tracker-list.ts';

export interface VendorDomain {
  /** A registrable or exact domain. It covers the domain and every subdomain. */
  domain: string;
  /** Vendor keys whose hits or libraries use the domain. */
  vendors: readonly string[];
  /** `isSpecificServerHost` refuses a `serverHosts` entry on this domain. The library domains added later do not have it. */
  refusedAsServerHost?: true;
}

export const vendorDomains: readonly VendorDomain[] = [
  { domain: 'google-analytics.com', vendors: ['ga4'], refusedAsServerHost: true },
  { domain: 'analytics.google.com', vendors: ['ga4'], refusedAsServerHost: true },
  { domain: 'googletagmanager.com', vendors: ['ga4', 'google-ads'], refusedAsServerHost: true },
  { domain: 'doubleclick.net', vendors: ['google-ads'], refusedAsServerHost: true },
  { domain: 'googleadservices.com', vendors: ['google-ads'], refusedAsServerHost: true },
  { domain: 'googlesyndication.com', vendors: ['google-ads'], refusedAsServerHost: true },
  { domain: 'google.com', vendors: ['ga4', 'google-ads'], refusedAsServerHost: true },
  { domain: 'facebook.com', vendors: ['meta'], refusedAsServerHost: true },
  { domain: 'facebook.net', vendors: ['meta', 'meta-gateway'], refusedAsServerHost: true },
  { domain: 'pinterest.com', vendors: ['pinterest'], refusedAsServerHost: true },
  { domain: 'pinimg.com', vendors: ['pinterest'] },
  { domain: 'licdn.com', vendors: ['linkedin'] },
  { domain: 'redditstatic.com', vendors: ['reddit'] },
];

export const refusedServerHostDomains: readonly string[] = vendorDomains.filter((d) => d.refusedAsServerHost).map((d) => d.domain);

/** The vendor keys that use `host`, whatever the path: the table, then the tracker list entries for the host. */
export function vendorsOfHost(host: string, trackers: readonly TrackerEntry[]): string[] {
  const h = host.toLowerCase();
  const keys: string[] = [];
  for (const { domain, vendors } of vendorDomains) {
    if (h === domain || h.endsWith(`.${domain}`)) keys.push(...vendors);
  }
  for (const entry of trackers) {
    if (hostMatches(h, [entry.host])) keys.push(entry.vendor);
  }
  return [...new Set(keys)];
}
