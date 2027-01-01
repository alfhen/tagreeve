import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Summary } from '../packages/cli/src/summary.ts';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { FIXTURE_CONFIG } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, scenario, site, type CliRun } from './cli-helpers.ts';

const SUMMARY_KEYS = [
  'runId', 'label', 'path', 'defaults', 'pass', 'ok', 'hits', 'dataLayer', 'tags', 'epochs', 'flags', 'skippedFields', 'results', 'canaries', 'testPayment', 'testServerContainer', 'serverContainer', 'baseline',
];
const SUMMARY_CONTAINER_KEYS = ['calls', 'exact', 'probable', 'unlinked', 'forwarded', 'notExact', 'error', 'loaderUnwrapped', 'unrecorded'];
const RECORD_CONTAINER_KEYS = ['image', 'startedAt', 'requests', 'passThrough', 'passThroughAnswers', 'refused', 'unlinked', 'error', 'loaderUnwrapped', 'diagnostics', 'unrecorded'];
const REQUEST_KEYS = ['type', 'id', 'runId', 'stepId', 't', 'method', 'url', 'resourceType', 'frameUrl', 'initiator', 'headers', 'postData', 'outcome', 'failure', 'redacted', 'secretsRedacted', 'captured', 'frame'];

let upstream: http.Server;
let env: Record<string, string>;
let json: CliRun;
let text: CliRun;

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
  const args = (...extra: string[]) => ['run', scenario('server-host-path'), '--site', site.url, '--out', outDir, '--network', 'server', '--server-container', ...extra];
  json = await runCli(args('--json'), env);
  text = await runCli(args(), env);
}, 300_000);

afterAll(async () => {
  await new Promise((resolve) => upstream?.close(resolve));
});

const summaryOf = (run: CliRun) => JSON.parse(run.stdout) as Summary;
const requestsOf = () => json.records!.requests;
const pathOf = (url: string) => new URL(url).pathname;

describe('serverHosts with a path prefix', () => {
  test('the record holds the request under the prefix and the one outside it', () => {
    const paths = requestsOf().map((r) => pathOf(r.url));
    expect(paths).toContain('/pwsgtm/g/collect');
    expect(paths).toContain('/other');
  });

  test('the request under the prefix reaches the container and keeps the browser URL, and the one outside does not', () => {
    const under = requestsOf().find((r) => pathOf(r.url) === '/pwsgtm/g/collect')!;
    expect(under.outcome).toBe('stubbed');
    expect(requestsOf().some((r) => r.captured === 'serverContainer')).toBe(true);
    expect(site.sgtmRequests).toContain('GET /other');
    expect(site.sgtmRequests.some((r) => r.endsWith('/pwsgtm/g/collect'))).toBe(false);
  });

  test('the run prints the container line and no idle warning', () => {
    for (const run of [json, text]) expect([0, 1]).toContain(run.code);
    expect(text.stdout).toMatch(/^Server container:/m);
    for (const run of [json, text]) expect(run.stderr).not.toContain('No request reached the server container');
  });

  test('the json summary and the record carry only the unrecorded counts as a new field', () => {
    const summary = summaryOf(json);
    expect(summary.serverContainer).toBeDefined();
    for (const key of Object.keys(summary)) expect(SUMMARY_KEYS).toContain(key);
    for (const key of Object.keys(summary.serverContainer!)) expect(SUMMARY_CONTAINER_KEYS).toContain(key);
    const recordKeys = Object.keys(json.records!.run.serverContainer!).sort();
    for (const key of recordKeys) expect(RECORD_CONTAINER_KEYS).toContain(key);
    expect(recordKeys).toEqual(['diagnostics', 'image', 'passThrough', 'passThroughAnswers', 'refused', 'requests', 'startedAt', 'unlinked', 'unrecorded']);
    expect(json.records!.run.serverContainer!.unrecorded).toEqual({ late: 0, incomplete: 0 });
    const under = requestsOf().find((r) => pathOf(r.url) === '/pwsgtm/g/collect')!;
    for (const key of Object.keys(under)) expect(REQUEST_KEYS).toContain(key);
  });
});
