import { expect, test } from 'vitest';
import { run, runText } from './cli-helpers.ts';

const NOTE = 'order was not judged in the main frame dataLayer: no config command was pushed';

test('the run output prints the consentModeOrder not-judged note under its PASS line and no other pass message but the idHandover note', async () => {
  const j = await run('plain-gtm-journey');
  const result = (JSON.parse(j.stdout) as { results: { expectation: string; pass: boolean; message: string }[] }).results.find((r) => r.expectation === 'builtin: consentModeOrder');
  expect(result?.pass).toBe(true);
  expect(result?.message).toBe(NOTE);
  const t = await runText('plain-gtm-journey');
  expect(t.code).toBe(0);
  const lines = t.stdout.split('\n');
  const i = lines.indexOf('  PASS builtin: consentModeOrder');
  expect(i).toBeGreaterThan(-1);
  expect(lines[i + 1]).toBe(`       ${NOTE}`);
  const extra = lines.filter((l, k) => k > 0 && k !== i + 1 && /^  PASS /.test(lines[k - 1]!) && l.startsWith('       ') && !/^       (evidence|note): /.test(l));
  // One context only, so idHandover says it judged nothing.
  expect(extra).toEqual(['       Only one context qualified for comparison (main frame on localhost), so the ID handover was not judged.']);
}, 150_000);
