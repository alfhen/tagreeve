import { expect, test } from 'vitest';
import { outDir, run, runCli, scenario, site } from './cli-helpers.ts';

const NAME = 'builtin: tagScriptFailed';
const HOST = 'tags.localhost';
const vars = (statuses: string, extra: string[] = []) => ['--var', `statuses=${statuses}`, ...extra.flatMap((v) => ['--var', v])];

interface Summary { results: { expectation: string; pass: boolean; severity?: string; message: string }[] }
const text = (statuses: string) => runCli(['run', scenario('tag-script-failed'), '--site', site.url, '--out', outDir, ...vars(statuses)]);
const result = (stdout: string) => (JSON.parse(stdout) as Summary).results.find((r) => r.expectation === NAME);

test('two 404 scripts and one 200 from a serverHosts host warn with host, path, status and count, and exit 0', async () => {
  const r = await run('tag-script-failed', vars('404,404,200'));
  expect(r.code).toBe(0);
  expect(result(r.stdout)).toMatchObject({ pass: false, severity: 'warn', message: `2 tag script loads answered an error: ${HOST}/pwtag/404/lib.js 404 x2.` });
  const scripts = r.records!.requests.filter((q) => new URL(q.url).hostname === HOST);
  expect(scripts).toHaveLength(3);
  expect(scripts.filter((q) => q.failure === 'net::ERR_ABORTED')).toHaveLength(2);
  const plain = await text('404,404,200');
  expect(plain.code).toBe(0);
  expect(plain.stdout).toContain('Result: pass with 1 warning');
  expect(plain.stdout).toContain(`2 tag script loads answered an error: ${HOST}/pwtag/404/lib.js 404 x2.`);
}, 120_000);

test('the only script from a serverHosts host answers 404: one warning, exit 0', async () => {
  const r = await run('tag-script-failed', vars('404'));
  expect(r.code).toBe(0);
  expect(result(r.stdout)).toMatchObject({ pass: false, severity: 'warn', message: `1 tag script load answered an error: ${HOST}/pwtag/404/lib.js 404 x1.` });
  const plain = await text('404');
  expect(plain.code).toBe(0);
  expect(plain.stdout).toContain('Result: pass with 1 warning');
  expect(plain.stdout).toContain(`1 tag script load answered an error: ${HOST}/pwtag/404/lib.js 404 x1.`);
}, 120_000);

test('the same 404 scripts on the site\'s own host give no result', async () => {
  const r = await run('tag-script-failed', vars('404,404', ['own=1']));
  expect(r.code).toBe(0);
  expect(r.records!.requests.filter((q) => new URL(q.url).pathname.startsWith('/pwtag/404/')).length).toBe(2);
  expect(result(r.stdout)).toBeUndefined();
}, 120_000);

test('scripts that all answer pass with their count', async () => {
  const r = await run('tag-script-failed', vars('200,200'));
  expect(result(r.stdout)).toMatchObject({ pass: true, message: `All 2 tag script loads answered: ${HOST} x2.` });
}, 120_000);

test('with tagScriptFailed: fail the run exits 1', async () => {
  const r = await run('tag-script-failed-fail', vars('404'));
  expect(r.code).toBe(1);
  expect(result(r.stdout)).toMatchObject({ pass: false, severity: 'fail' });
}, 120_000);

test('the message holds no query value, no value-like file name part, folder or suffix, and the test finds each value in the record first', async () => {
  const hex = 'a3f9c2d41b7e4c58a3f9c2d41b7e4c58';
  const folder = 'b4e0d3e52c8f5d69b4e0d3e52c8f5d69';
  const r = await run('tag-script-failed', vars('404', [`file=${folder}/app.${hex}.415.555.0123.js`, 'query=cid=fake.person@example.com']));
  const recorded = r.records!.requests.find((q) => new URL(q.url).hostname === HOST)!;
  for (const value of [hex, folder, 'fake.person@example.com']) expect(recorded.url).toContain(value);
  const message = result(r.stdout)!.message;
  expect(message).toBe(`1 tag script load answered an error: ${HOST}/pwtag/404/(other)/(other).js 404 x1.`);
  for (const value of [hex, folder, 'fake.person', '?']) expect(message).not.toContain(value);

  const suffixed = await run('tag-script-failed', vars('404', [`file=lib.${hex}`]));
  expect(new URL(suffixed.records!.requests.find((q) => new URL(q.url).hostname === HOST)!.url).pathname).toContain(hex);
  expect(result(suffixed.stdout)!.message).toBe(`1 tag script load answered an error: ${HOST}/pwtag/404/(other) 404 x1.`);
}, 120_000);

const blocked = (status: number) => `1 tag script load answered an error: ${HOST}/pwtag/${status}/lib.js blocked by the browser, status unknown x1.`;

test.each([
  ['404', 'html'],
  ['500', 'html'],
  ['404', 'json'],
  ['404', 'plain+nosniff'],
])('a %s answer with type %s ends blocked by the browser and still warns, exit 0', async (status, type) => {
  const r = await run('tag-script-failed', vars(status, [`type=${type}`]));
  expect(r.code).toBe(0);
  const recorded = r.records!.requests.find((q) => new URL(q.url).hostname === HOST)!;
  expect(recorded.failure).toBe('net::ERR_BLOCKED_BY_ORB');
  expect(r.records!.responses.some((p) => p.requestId === recorded.id)).toBe(false);
  expect(result(r.stdout)).toMatchObject({ pass: false, severity: 'warn', message: blocked(Number(status)) });
}, 120_000);

test('a blocked HTML error page exits 1 at tagScriptFailed: fail', async () => {
  const r = await run('tag-script-failed-fail', vars('404', ['type=html']));
  expect(r.code).toBe(1);
  expect(result(r.stdout)).toMatchObject({ pass: false, severity: 'fail', message: blocked(404) });
}, 120_000);

test('a text/javascript error answer keeps its status', async () => {
  const r = await run('tag-script-failed', vars('404,500'));
  expect(result(r.stdout)!.message).toBe(`2 tag script loads answered an error: ${HOST}/pwtag/404/lib.js 404 x1, ${HOST}/pwtag/500/lib.js 500 x1.`);
}, 120_000);
