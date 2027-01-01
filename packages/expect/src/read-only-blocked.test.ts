import { expect, test } from 'vitest';
import type { Flag } from '@tagreeve/core';
import { readOnlyBlocked } from './read-only-blocked.ts';

const flag = (n: number, text: string) => ({ id: `f${text}`, kind: 'readOnlyBlocked', recordIds: [`r${text}`], detail: `Read-only mode blocked ${n} request(s): ${text}. Nothing was sent.` }) as Flag;

test('counts and lists masked blocked writes, capped at ten groups', () => {
  expect(readOnlyBlocked([])).toEqual({ pass: true, evidence: [], message: 'No write was blocked.' });
  const flags = Array.from({ length: 12 }, (_, i) => flag(i === 0 ? 2 : 1, `POST example.test/path${i}`));
  const found = readOnlyBlocked(flags);
  expect(found.pass).toBe(false);
  expect(found.message).toContain('13 writes were blocked and not sent: example.test/path0 POST x2');
  expect(found.message).toContain('and 2 more');
  expect(found.message).not.toContain('path10');
});
