import { valueKinds } from '@tagreeve/core';

export const VALUE_CLASSES = ['empty', 'gid variant', 'gid product', 'gid other', 'uuid', 'hash', 'email', 'url', 'date', 'currency code', 'numeric', 'phone', 'text'] as const;
export type ValueClass = (typeof VALUE_CLASSES)[number];

export function valueClass(value: string): ValueClass {
  if (value === '') return 'empty';
  if (/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(value)) return 'gid variant';
  if (/^gid:\/\/shopify\/Product\/\d+$/.test(value)) return 'gid product';
  if (/^gid:\/\/[^/]+\/[^/]+\/[^/]+$/.test(value)) return 'gid other';
  if (/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) return 'uuid';
  const kinds = valueKinds(value);
  if (kinds.has('hash')) return 'hash';
  if (kinds.has('email')) return 'email';
  if (/^https?:\/\//i.test(value)) return 'url';
  if (/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value)) return 'date';
  if (/^[A-Z]{3}$/.test(value)) return 'currency code';
  if (/^\+\d{8,15}$/.test(value)) return 'phone';
  if (/^[+-]?\d+(?:\.\d+)?$/.test(value)) return 'numeric';
  if (kinds.has('phone')) return 'phone';
  return 'text';
}
