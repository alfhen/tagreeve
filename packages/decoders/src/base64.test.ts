import { expect, test } from 'vitest';
import { decodeBase64Latin1, decodeBase64Text } from './base64.ts';

test('decodeBase64Latin1 reads each byte as one character, as btoa wrote it', () => {
  const bytes = Buffer.from([0x63, 0xe9, 0x92]);
  expect(decodeBase64Latin1(bytes.toString('base64'))).toBe('c\u00e9\u0092');
  expect(decodeBase64Latin1(bytes.toString('base64url'))).toBe('c\u00e9\u0092');
  expect(decodeBase64Text(bytes.toString('base64'))).toBeUndefined();
});

test('decodeBase64Latin1 gives nothing for text that is not base64', () => {
  for (const value of ['not base64!', 'abc', '', 'a=b=']) expect(decodeBase64Latin1(value)).toBeUndefined();
});
