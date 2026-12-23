import { describe, expect, test } from 'vitest';
import { classifyLogLine, createDiagnosticsCounter } from './diagnostics.ts';

// Intent: the record keeps fixed diagnostic categories and counts, never container log text (docs/plan-0.15.0.md, Decision 22).
describe('classifyLogLine', () => {
  test.each([
    ['Error: self-signed certificate in certificate chain', 'tlsError'],
    ['request failed, code UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'tlsError'],
    ['Proxy answered 407 Proxy Authentication Required', 'proxyRefused'],
    ['connect ECONNREFUSED 10.0.0.2:3128', 'connectionError'],
    ['TypeError: fetch failed', 'connectionError'],
    ['No client claimed the request', 'unclaimedRequest'],
    ['The request was not claimed by any client', 'unclaimedRequest'],
    ['Tag "GA4" failed to run', 'tagFailure'],
    ['Vendor call failed: the proxy answered 502', 'tagFailure'],
    ['Listening on 8080', 'unrecognized'],
    ['Fetching https://www.googletagmanager.com/server.js?id=GTM-PWTEST1', 'unrecognized'],
  ] as const)('%s is %s', (line, category) => {
    expect(classifyLogLine(line)).toBe(category);
  });

  test('a blank line is no category', () => {
    expect(classifyLogLine('')).toBeUndefined();
    expect(classifyLogLine('   ')).toBeUndefined();
  });
});

describe('createDiagnosticsCounter', () => {
  test('counts every line of the run, not only a tail, and holds no line text', () => {
    const counter = createDiagnosticsCounter();
    for (let i = 0; i < 50; i++) counter.add('No client claimed the request');
    counter.add('secret-ish free text pw-fixture-access-token');
    counter.add('');
    const counts = counter.counts();
    expect(counts).toEqual({ unclaimedRequest: 50, unrecognized: 1 });
    expect(JSON.stringify(counts)).not.toContain('pw-fixture');
  });

  test('counts() is a copy', () => {
    const counter = createDiagnosticsCounter();
    counter.add('x');
    counter.counts().unrecognized = 99;
    expect(counter.counts()).toEqual({ unrecognized: 1 });
  });
});
