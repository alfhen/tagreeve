import { readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Summary } from '../packages/cli/src/summary.ts';
import { NOTE_TEXT } from '../packages/cli/src/report/model.ts';
import type { RunRecords } from '../packages/core/src/index.ts';
import { fakeWorkspace } from '../fixtures/site/src/containers.ts';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { FIXTURE_AUTH, FIXTURE_CONFIG } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, scenario, site, type CliRun } from './cli-helpers.ts';

const PLANT = 'pw-planted-event-0001';
const REPORT_PATH = '/server-tag-report';
const b64 = (s: string) => Buffer.from(s).toString('base64');
// The middle of the base64 text does not depend on what precedes the value, so each alignment is covered.
const authForms = (auth: string) => [auth, encodeURIComponent(auth), ...[0, 1, 2].map((k) => b64('A'.repeat(k) + auth).slice(4, -4))];
const configForms = [FIXTURE_CONFIG, ...authForms(FIXTURE_AUTH), ...authForms(fakeWorkspace.gtm_auth)];

let upstream: http.Server;
let env: Record<string, string>;
let override: string;

beforeAll(async () => {
  upstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('// fake google file');
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  env = {
    TAGREEVE_TEST_SERVER_CONTAINER_CMD: standInContainerPath,
    TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    TAGREEVE_SERVER_CONTAINER_CONFIG: FIXTURE_CONFIG,
    TAGREEVE_TEST_GTM_ORIGIN: site.containerUrl,
  };
  override = join(outDir, 'server-tag-reports-override.json');
  await writeFile(override, JSON.stringify({ container: 'GTM-PWTEST1', gtmAuth: fakeWorkspace.gtm_auth, gtmPreview: fakeWorkspace.gtm_preview }));
});

afterAll(async () => {
  await new Promise((resolve) => upstream?.close(resolve));
});

const args = (name: string, ...extra: string[]) => ['run', scenario(name), '--site', site.url, '--out', outDir, '--server-container', '--gtm-override', override, ...extra];
const summaryOf = (run: CliRun) => JSON.parse(run.stdout) as Summary;
const serverReports = (records: RunRecords) => records.tagReports.filter((r) => r.side === 'server');
const result = (summary: Summary, needle: string) => summary.results.find((r) => r.expectation.includes(needle))!;
const serverContainerRequests = (records: RunRecords) => records.requests.filter((r) => r.captured === 'serverContainer');
const browserHitsToContainer = (records: RunRecords) => records.requests.filter((r) => r.captured !== 'serverContainer' && r.url.startsWith(site.sgtmUrl) && r.url.includes('/capi'));

describe('the stand-in container runs the server tag reporter template', () => {
  let on: CliRun;
  let onText: CliRun;
  let onRecordText: string;

  beforeAll(async () => {
    on = await runCli(args('server-tag-reports-on', '--json'), env);
    onText = await runCli(args('server-tag-reports-on'), env);
    onRecordText = on.records ? await readFile(summaryOf(on).path, 'utf8') : '';
  }, 180_000);

  test('the record has a server report with a client and a failed tag, and no request for the report path', () => {
    const records = on.records!;
    const server = serverReports(records);
    expect(server.length).toBeGreaterThan(0);
    expect(server.some((r) => r.container === 'GTM-PWTEST1' && r.client !== undefined && r.client !== '' && r.tags.some((t) => t.status === 'failure'))).toBe(true);
    expect(records.requests.filter((r) => new URL(r.url).pathname === REPORT_PATH)).toEqual([]);
    expect(summaryOf(on).results.filter((r) => `${r.expectation} ${r.message ?? ''}`.includes(REPORT_PATH))).toEqual([]);

    const tags = summaryOf(on).tags!;
    expect(tags['GTM-PWTEST1/server']).toMatchObject({ side: 'server' });
    expect((tags['GTM-PWTEST1/server'] as { reports: number }).reports).toBeGreaterThan(0);
    expect(tags['GTM-PWTEST1']).toMatchObject({ side: 'web' });
    expect(onText.stdout).toMatch(/^Tags GTM-PWTEST1\/server: /m);
  });

  test('a side server rule passes for the tag that ran and fails for one that did not, and side web is not met by the server report', () => {
    const records = on.records!;
    const server = serverReports(records);
    expect(server.some((r) => r.tags.some((t) => t.id === '201'))).toBe(true);
    expect(server.some((r) => r.tags.some((t) => t.id === '203'))).toBe(false);
    expect(records.tagReports.filter((r) => r.side === 'web').some((r) => r.tags.some((t) => t.id === '201'))).toBe(false);

    const summary = summaryOf(on);
    expect(result(summary, '"id":"201","side":"server"')).toMatchObject({ pass: true });
    const missing = result(summary, '"id":"203"');
    expect(missing.pass).toBe(false);
    expect(missing.note).toBeUndefined();
    const web = result(summary, '"id":"201","side":"web"');
    expect(web.pass).toBe(false);
    expect(web.note).toBeUndefined();
  });

  test('the event value and the config forms are in the input and in no report, summary or output', () => {
    const records = on.records!;
    const container = serverContainerRequests(records);
    expect(container.length).toBeGreaterThan(0);
    expect(browserHitsToContainer(records).some((r) => `${r.url}${r.postData ?? ''}`.includes(PLANT))).toBe(true);
    expect(container.some((r) => r.url.includes(PLANT))).toBe(true);
    expect(serverReports(records).length).toBeGreaterThan(0);

    expect(serverReports(records).map((r) => JSON.stringify(r)).join('\n')).not.toContain(PLANT);
    expect(JSON.stringify(summaryOf(on).tags)).not.toContain(PLANT);
    expect(onText.stdout.split('\n').filter((line) => line.startsWith('Tags ')).join('\n')).not.toContain(PLANT);

    expect(env.TAGREEVE_SERVER_CONTAINER_CONFIG).toBe(FIXTURE_CONFIG);
    expect(Buffer.from(FIXTURE_CONFIG, 'base64').toString()).toContain(FIXTURE_AUTH);
    for (const form of configForms) {
      for (const text of [onRecordText, JSON.stringify(onText.records ?? {}), on.stdout, on.stderr, onText.stdout, onText.stderr]) expect(text).not.toContain(form);
    }
  });

  test('without the opt-in query the stand-in gets the hit and there is no server report', async () => {
    const off = await runCli(args('server-tag-reports-off', '--json'), env);
    const offText = await runCli(args('server-tag-reports-off'), env);
    const records = off.records!;
    expect(serverContainerRequests(records).length).toBeGreaterThan(0);
    const hits = browserHitsToContainer(records);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((r) => r.url.includes('tagreport=server'))).toBe(false);

    expect(serverReports(records)).toEqual([]);
    const summary = summaryOf(off);
    expect(summary.tags ?? {}).not.toHaveProperty('GTM-PWTEST1/server');
    const rule = result(summary, '"id":"201","side":"server"');
    expect(rule.pass).toBe(false);
    expect(rule.note).toBe('noServerTagReports');

    const line = `note: ${NOTE_TEXT.noServerTagReports}`;
    expect(offText.stdout).toContain(line);
    expect(line).toContain('tagreeve template server --json');
    expect(line).toContain('--server-container');
    expect(line).not.toContain('--gtm-override');
  }, 180_000);
});
