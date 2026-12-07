import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Summary } from '../packages/cli/src/summary.ts';
import { fakeWorkspace } from '../fixtures/site/src/containers.ts';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { FIXTURE_CONFIG } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, site, type CliRun } from './cli-helpers.ts';

const REPORTER = 'Tagreeve reporter';
const SELF_ONLY_EVENT = 'pw_reporter_only';

let upstream: http.Server;
let env: Record<string, string>;
let override: string;
let scenarioPath: string;
let cli: CliRun;

// The scenario is written here so the repo holds no new scenario file. Both hits go to the stand-in: one event with the two tags and the reporter, one with the reporter alone.
const scenarioText = `start: /container/tags
steps:
  - wait: 2s
  - evaluate: "new Promise(function (r) { var s = document.createElement('script'); s.src = '/fixture-config.js'; s.onload = r; document.head.appendChild(s); }).then(function () { var u = window.__PW_FIXTURE.sgtmUrl + '/capi?tagreport='; var o = { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' } }; return fetch(u + 'server', Object.assign({ body: JSON.stringify({ event_name: 'purchase', event_id: 'pw-event-1' }) }, o)).then(function () { return fetch(u + 'server-self', Object.assign({ body: JSON.stringify({ event_name: '${SELF_ONLY_EVENT}', event_id: 'pw-event-2' }) }, o)); }); }).then(function () { return true; })"
  - wait: 3s
expect:
  must:
    - { tag: { name: "*", side: server, event: ${SELF_ONLY_EVENT} } }
options: { seed: 1, network: server, serverHosts: [127.0.0.1], allowUnknownDestination: true }
`;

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
  override = join(outDir, 'server-tag-reporter-self-override.json');
  scenarioPath = join(outDir, 'server-tag-reporter-self.yml');
  await writeFile(override, JSON.stringify({ container: 'GTM-PWTEST1', gtmAuth: fakeWorkspace.gtm_auth, gtmPreview: fakeWorkspace.gtm_preview }));
  await writeFile(scenarioPath, scenarioText);
  cli = await runCli(['run', scenarioPath, '--site', site.url, '--out', outDir, '--server-container', '--gtm-override', override, '--json'], env);
}, 180_000);

afterAll(async () => {
  await new Promise((resolve) => upstream?.close(resolve));
});

describe('the server reporter leaves itself out', () => {
  test('fired holds the two tags and not the reporter entry', () => {
    const summary = JSON.parse(cli.stdout) as Summary;
    const entry = summary.tags!['GTM-PWTEST1/server'] as { fired: { id: string; name: string | null }[] };
    expect(entry.fired.map((t) => t.id).sort()).toEqual(['201', '202']);
    expect(entry.fired.some((t) => t.name === REPORTER)).toBe(false);
    expect(entry.fired.some((t) => t.id === '299')).toBe(false);
  });

  test('a name * rule on an event where only the reporter ran fails with found none and no note', () => {
    const summary = JSON.parse(cli.stdout) as Summary;
    const rule = summary.results.find((r) => r.expectation.includes('"name":"*"'))!;
    expect(rule.pass).toBe(false);
    expect(rule.message).toContain('found none');
    expect(rule.note).toBeUndefined();
  });

  test('the reporter-only event has a server report with no tags', () => {
    const server = cli.records!.tagReports.filter((r) => r.side === 'server');
    const onlyReporter = server.filter((r) => r.event === SELF_ONLY_EVENT);
    expect(onlyReporter.length).toBeGreaterThan(0);
    expect(onlyReporter.every((r) => r.tags.length === 0)).toBe(true);
  });
});
