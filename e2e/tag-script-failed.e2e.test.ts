import { expect, test } from 'vitest';
import { run } from './cli-helpers.ts';

// Intent: docs/plan-0.16.0.md V160 (issue #1911), acceptance V160-1, -2, -3, -5 and -7.
const NAME = 'builtin: tagScriptFailed';
const HOST = 'tags.localhost';
const vars = (statuses: string, extra: string[] = []) => ['--var', `statuses=${statuses}`, ...extra.flatMap((v) => ['--var', v])];

interface Summary { results: { expectation: string; pass: boolean; severity?: string; message: string }[]; warnings?: number }
const result = (stdout: string) => (JSON.parse(stdout) as Summary).results.find((r) => r.expectation === NAME);

test('two 404 scripts and one 200 from a serverHosts host warn with host, path, status and count, and exit 0', async () => {
  const r = await run('tag-script-failed', vars('404,404,200'));
  expect(r.code).toBe(0);
  expect(result(r.stdout)).toMatchObject({ pass: false, severity: 'warn', message: `2 tag script loads answered an error: ${HOST}/pwtag/404/lib.js 404 x2.` });
  const scripts = r.records!.requests.filter((q) => new URL(q.url).hostname === HOST);
  expect(scripts).toHaveLength(3);
  expect(scripts.filter((q) => q.failure === 'net::ERR_ABORTED')).toHaveLength(2);
}, 120_000);

test('the only script from a serverHosts host answers 404: one warning, exit 0', async () => {
  const r = await run('tag-script-failed', vars('404'));
  expect(r.code).toBe(0);
  expect(result(r.stdout)).toMatchObject({ pass: false, severity: 'warn', message: `1 tag script load answered an error: ${HOST}/pwtag/404/lib.js 404 x1.` });
}, 120_000);

test('the same 404 scripts on the site\'s own host give no result', async () => {
  const r = await run('tag-script-failed', vars('404,404', ['own=1']));
  expect(r.code).toBe(0);
  expect(r.records!.requests.filter((q) => new URL(q.url).pathname.startsWith('/pwtag/404/')).length).toBe(2);
  expect(result(r.stdout)).toBeUndefined();
}, 120_000);

test('scripts that all answer pass with their count', async () => {
  const r = await run('tag-script-failed', vars('200,200'));
  expect(result(r.stdout)).toMatchObject({ pass: true, message: 'All 2 tag script loads from vendor and server hosts answered.' });
}, 120_000);

test('with tagScriptFailed: fail the run exits 1', async () => {
  const r = await run('tag-script-failed-fail', vars('404'));
  expect(r.code).toBe(1);
  expect(result(r.stdout)).toMatchObject({ pass: false, severity: 'fail' });
}, 120_000);

test('the message holds no query value and no value-like file name, and the test finds each value in the record first', async () => {
  const hex = 'a3f9c2d41b7e4c58a3f9c2d41b7e4c58';
  const r = await run('tag-script-failed', vars('404', [`file=${hex}.js`, 'query=cid=fake.person@example.com']));
  const recorded = r.records!.requests.find((q) => new URL(q.url).hostname === HOST)!;
  for (const value of [hex, 'fake.person@example.com']) expect(recorded.url).toContain(value);
  const message = result(r.stdout)!.message;
  expect(message).toBe(`1 tag script load answered an error: ${HOST}/pwtag/404/(other).js 404 x1.`);
  for (const value of [hex, 'fake.person', '?']) expect(message).not.toContain(value);
}, 120_000);
