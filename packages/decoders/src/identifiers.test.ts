import { expect, test } from 'vitest';
import { identifierClass } from './identifiers.ts';

const SIX = ['email', 'phone', 'firstname', 'lastname', 'address', 'postcode'];

test.each(SIX)('%s is ads identity for meta-sgtm only', (name) => {
  expect(identifierClass(name, 'meta-sgtm')).toBe('adsIdentity');
  expect(identifierClass(name)).toBe('analytics');
  expect(identifierClass(name, 'meta')).toBe('analytics');
});

test('another name is judged as before for meta-sgtm', () => {
  expect(identifierClass('city', 'meta-sgtm')).toBe('analytics');
  expect(identifierClass('uid', 'meta-sgtm')).toBe('analytics');
  expect(identifierClass('em', 'meta-sgtm')).toBe('adsIdentity');
  expect(identifierClass('cid_hash', 'meta-sgtm')).toBe('clientIdHash');
});
