import { describe, expect, it } from 'vitest';
import { valueClass } from './value-class.ts';

describe('C140 Decision 4 value classes', () => {
  it.each([
    ['', 'empty'],
    ['gid://shopify/ProductVariant/40000000001', 'gid variant'],
    ['gid://shopify/Product/1234567890', 'gid product'],
    ['gid://shopify/Collection/1', 'gid other'],
    ['550e8400-e29b-41d4-a716-446655440000', 'uuid'],
    ['a'.repeat(64), 'hash'],
    ['fake.person@example.test', 'email'],
    ['https://shop.example/p', 'url'],
    ['2026-12-17', 'date'],
    ['2026-12-17T10:00:00Z', 'date'],
    ['USD', 'currency code'],
    ['40000000001', 'numeric'],
    ['-10.50', 'numeric'],
    ['+45 20 00 00 00', 'phone'],
    ['+45-20-00-00-00', 'phone'],
    ['+12345678', 'phone'],
    ['+123456789012345', 'phone'],
    ['+4512345678', 'phone'],
    ['+46701740620', 'phone'],
    ['4512345678', 'numeric'],
    ['+1234567', 'numeric'],
    ['+1234567890123456', 'numeric'],
    ['sku-1', 'text'],
  ])('classifies a specified form', (value, expected) => {
    expect(valueClass(value)).toBe(expected);
  });
});
