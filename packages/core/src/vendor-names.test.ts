import { expect, test } from 'vitest';
import { VENDOR_NAMES, vendorName } from './vendor-names.ts';

test('the table keeps its names', () => {
  expect(vendorName('meta-capi')).toBe('Meta Conversions API');
  expect(vendorName('meta-gateway')).toBe('Meta Conversions API Gateway');
  expect(vendorName('meta-sgtm')).toBe('Meta event to the server container');
  expect(vendorName('ga4')).toBe('Google Analytics 4');
  expect(vendorName('sgtm')).toBe('server container');
  expect(Object.keys(VENDOR_NAMES)).toHaveLength(12);
});

test('a key with no entry, including a prototype name, is its own name', () => {
  for (const key of ['acme-pixel', 'constructor', 'toString', '__proto__']) expect(vendorName(key)).toBe(key);
});
