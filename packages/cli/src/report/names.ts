import { vendorName } from '@tagreeve/core';

export function vendorLabel(key: string): string {
  const name = vendorName(key);
  return name === key ? key : `${name} (${key})`;
}

export const byVendorName = (a: string, b: string): number => vendorName(a).localeCompare(vendorName(b)) || a.localeCompare(b);

export function rowLabel(row: { vendor: string; server?: true }): string {
  return row.server ? `${vendorLabel(row.vendor)}, sent by the server container` : vendorLabel(row.vendor);
}
