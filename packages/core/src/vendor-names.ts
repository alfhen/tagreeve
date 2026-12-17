/** The one table of plain vendor names. Every layer reads it. */
export const VENDOR_NAMES: Readonly<Record<string, string>> = {
  ga4: 'Google Analytics 4',
  'google-ads': 'Google Ads',
  meta: 'Meta',
  'meta-capi': 'Meta Conversions API',
  'meta-gateway': 'Meta Conversions API Gateway',
  'meta-sgtm': 'Meta event to the server container',
  pinterest: 'Pinterest',
  'pinterest-capi': 'Pinterest Conversions API',
  sgtm: 'server container',
  linkedin: 'LinkedIn',
  'microsoft-uet': 'Microsoft UET',
  reddit: 'Reddit',
};

/** A key with no entry, such as a `--tracker-list` vendor, is its own name. */
export function vendorName(key: string): string {
  return Object.hasOwn(VENDOR_NAMES, key) ? VENDOR_NAMES[key]! : key;
}
