import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Summary } from '../packages/cli/src/summary.ts';
import { fakeWorkspace } from '../fixtures/site/src/containers.ts';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { FIXTURE_AUTH, FIXTURE_CONFIG } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, scenario, site, type CliRun } from './cli-helpers.ts';

const IDLE_WARNING = 'Warning: No request reached the server container. No request to serverHosts (::1) was routed to it. Check that the site still sends to that host.';
const SUMMARY_KEYS = [
  'runId', 'label', 'path', 'defaults', 'pass', 'ok', 'hits', 'dataLayer', 'tags', 'epochs', 'flags', 'skippedFields', 'results', 'canaries', 'testPayment', 'testServerContainer', 'serverContainer', 'baseline',
];
const b64 = (s: string) => Buffer.from(s).toString('base64');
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
  override = join(outDir, 'server-container-idle-override.json');
  await writeFile(override, JSON.stringify({ container: 'GTM-PWTEST1', gtmAuth: fakeWorkspace.gtm_auth, gtmPreview: fakeWorkspace.gtm_preview }));
});

afterAll(async () => {
  await new Promise((resolve) => upstream?.close(resolve));
});

const args = (name: string, ...extra: string[]) => ['run', scenario(name), '--site', site.url, '--out', outDir, '--server-container', '--gtm-override', override, ...extra];
const summaryOf = (run: CliRun) => JSON.parse(run.stdout) as Summary;
const lines = (text: string) => text.split('\n');
const warningLines = (run: CliRun) => lines(run.stderr).filter((l) => l.includes('No request reached'));

describe('a container that no request reached', () => {
  let idleJson: CliRun;
  let idleText: CliRun;
  let offJson: CliRun;
  let offText: CliRun;
  let idleRecordText: string;
  let offRecordText: string;
  let suiteRun: CliRun;

  beforeAll(async () => {
    idleJson = await runCli(args('server-container-idle', '--json'), env);
    idleText = await runCli(args('server-container-idle'), env);
    offJson = await runCli(args('server-tag-reports-off', '--json'), env);
    offText = await runCli(args('server-tag-reports-off'), env);
    idleRecordText = await readFile(summaryOf(idleJson).path, 'utf8');
    offRecordText = await readFile(summaryOf(offJson).path, 'utf8');

    const folder = await mkdtemp(join(outDir, 'idle-suite-'));
    await copyFile(scenario('server-container-idle'), join(folder, 'server-container-idle.yml'));
    suiteRun = await runCli(['suite', folder, '--site', site.url, '--out', join(folder, 'out'), '--server-container', '--variant', `workspace=${override}`, '--json'], env);
  }, 300_000);

  test('the page sends to the fixture host and no request goes to the serverHosts host', () => {
    const records = idleJson.records!;
    expect(records.requests.some((r) => r.url.startsWith(site.sgtmUrl))).toBe(true);
    expect(records.requests.some((r) => ['[::1]', '::1'].includes(new URL(r.url).hostname))).toBe(false);
    expect(records.run.serverContainer).toBeDefined();
    expect(records.run.serverContainer?.error).toBeUndefined();
  });

  test('the warning prints on stderr in text and json mode, and the run exits 1', () => {
    for (const run of [idleJson, idleText]) {
      expect(run.code).toBe(1);
      expect(lines(run.stderr)).toContain(IDLE_WARNING);
      expect(warningLines(run)).toHaveLength(1);
      expect(run.stdout).not.toContain('No request reached the server container.');
    }
  });

  test('the json summary has the same keys as a run without the warning, and no new field', () => {
    const idle = summaryOf(idleJson);
    const off = summaryOf(offJson);
    expect(Object.keys(idle).sort()).toEqual(Object.keys(off).sort());
    for (const key of Object.keys(idle)) expect(SUMMARY_KEYS).toContain(key);
    expect(idle.serverContainer).toMatchObject({ calls: 0 });
  });

  test('the server rule gets the idle message, and the rejected check passes', () => {
    const summary = summaryOf(idleJson);
    const rule = summary.results.find((r) => r.expectation.includes('"id":"201","side":"server"'))!;
    expect(rule.note).toBe('noServerTagReports');
    expect(rule.message).toMatch(/^cannot evaluate: no request reached the server container/);
    const rejected = summary.results.find((r) => r.expectation === 'builtin: serverContainerRejected')!;
    expect(rejected).toMatchObject({ pass: true, message: 'No requests to the server container to check.' });
  });

  test('a run whose page sends to the host prints no warning', () => {
    const records = offJson.records!;
    expect(records.requests.some((r) => r.url.startsWith(site.sgtmUrl) && r.url.includes('/capi'))).toBe(true);
    expect(records.requests.some((r) => r.captured === 'serverContainer')).toBe(true);
    for (const run of [offJson, offText]) expect(run.stderr).not.toContain('No request reached');
    const rule = summaryOf(offJson).results.find((r) => r.expectation.includes('"id":"201","side":"server"'))!;
    // The fixture page's web reporter also posts to this serverHosts host and gets 404s, so serverContainerRejected fails and the rule keeps the generic message.
    expect(rule.note).toBe('noServerTagReports');
    expect(rule.message).toBe('cannot evaluate: no tag report from any container on the server side.');
  });

  test('a one-cell suite prints the warning once with the cell name, and the manifest is unchanged', () => {
    const cellLines = lines(suiteRun.stderr).filter((l) => l.includes('No request reached'));
    expect(cellLines).toHaveLength(1);
    expect(cellLines[0]!.startsWith('Warning: server-container-idle workspace: No request reached the server container.')).toBe(true);
    const manifest = JSON.parse(suiteRun.stdout) as { suiteSchemaVersion: number; cells: unknown[] };
    expect(manifest.suiteSchemaVersion).toBe(3);
    expect(manifest.cells).toHaveLength(1);
    expect(suiteRun.stdout).not.toContain('No request reached');
  });

  test('no config form is in any output or record, and the warning lines hold no URL, path or query', () => {
    expect(env.TAGREEVE_SERVER_CONTAINER_CONFIG).toBe(FIXTURE_CONFIG);
    expect(Buffer.from(FIXTURE_CONFIG, 'base64').toString()).toContain(FIXTURE_AUTH);
    const texts = [idleJson, idleText, offJson, offText, suiteRun].flatMap((r) => [r.stdout, r.stderr]);
    for (const form of configForms) for (const text of [...texts, idleRecordText, offRecordText]) expect(text).not.toContain(form);
    for (const run of [idleJson, idleText, suiteRun]) {
      expect(warningLines(run)).toHaveLength(1);
      for (const line of warningLines(run)) {
        expect(line).not.toContain('http');
        expect(line).not.toContain('/');
        expect(line).not.toContain('?');
      }
    }
  });
});
