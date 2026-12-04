import { expect, it } from 'vitest';
import { MARKER_HEADER, MARKER_VALUE } from './marker.ts';

it('names the marker header and value', () => {
  expect(MARKER_HEADER).toBe('x-tagreeve');
  expect(MARKER_VALUE).toBe('1');
});
