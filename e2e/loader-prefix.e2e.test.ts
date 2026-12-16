import { readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Request, RunRecords } from '../packages/core/src/index.ts';
import { STAPE_LOADER_TRANSPORT } from '../packages/decoders/src/index.ts';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { FIXTURE_CONFIG } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, scenario, site, type CliRun } from './cli-helpers.ts';

const decodedK = (r: Request) => Buffer.from(new URL(r.url).searchParams.get('k')!, 'base64').toString('utf8');
const loaderRequests = (records: RunRecords): Request[] =>
  records.requests.filter((r) => r.url.startsWith(site.sgtmUrl) && new URL(r.url).pathname === '/pwpath/pwloader' && !r.captured);

function expectThreeRequests(records: RunRecords): Request[] {
  const requests = loaderRequests(records);
  expect(requests).toHaveLength(3);
  expect(decodedK(requests[0]!)).toMatch(/^\/g\/collect\?/);
  expect(decodedK(requests[1]!)).toMatch(/^\/data\?/);
  expect(decodedK(requests[2]!)).toBe('/not-a-collection');
  return requests;
}

describe('stub mode', () => {
  let r: CliRun;

  beforeAll(async () => {
    r = await runCli(['run', scenario('loader-prefix'), '--site', site.url, '--out', outDir, '--json']);
  }, 120_000);

  test('the prefixed loader URLs make a ga4 hit and an sgtm hit, and the unknown path makes none', () => {
    const records = r.records!;
    const requests = expectThreeRequests(records);
    const hitsOf = (q: Request) => records.hits.filter((h) => h.requestId === q.id);
    for (const [q, vendor] of [[requests[0]!, 'ga4'], [requests[1]!, 'sgtm']] as const) {
      expect(q.outcome).toBe('stubbed');
      const hits = hitsOf(q);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.vendor).toBe(vendor);
      expect(hits[0]!.transport.endsWith(STAPE_LOADER_TRANSPORT)).toBe(true);
    }
    expect(hitsOf(requests[2]!)).toHaveLength(0);
    expect(requests[2]!.outcome).not.toBe('stubbed');
  });
});

describe('server mode with the stand-in container', () => {
  let upstream: http.Server;
  let r: CliRun;
  let recordText: string;

  beforeAll(async () => {
    upstream = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end('// fake google file'));
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const file = join(outDir, 'loader-prefix-server.yml');
    const stub = await readFile(scenario('loader-prefix'), 'utf8');
    await writeFile(file, stub.replace('network: stub', 'network: server'));
    r = await runCli(['run', file, '--site', site.url, '--out', outDir, '--json', '--server-container'], {
      TAGREEVE_TEST_SERVER_CONTAINER_CMD: standInContainerPath,
      TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      TAGREEVE_SERVER_CONTAINER_CONFIG: FIXTURE_CONFIG,
    });
    recordText = await readFile((JSON.parse(r.stdout) as { path: string }).path, 'utf8');
  }, 300_000);

  afterAll(async () => {
    await new Promise((resolve) => upstream?.close(resolve));
  });

  test('keeps the browser URL, counts the two unwrapped requests and keeps schema 5', () => {
    const records = r.records!;
    expectThreeRequests(records);
    expect(records.run.serverContainer!.loaderUnwrapped!.requests).toBe(2);
    // The stand-in answers 200 to POST /g/collect and 202 to the marked POST /data. A loader path it got unchanged would be a 404.
    const statusOf = (q: Request) => records.responses.find((s) => s.requestId === q.id)!.status;
    const requests = loaderRequests(records);
    expect(requests.map(statusOf)).toEqual([200, 202, expect.any(Number)]);
    expect(statusOf(requests[2]!)).not.toBe(200);
    expect((JSON.parse(r.stdout) as { serverContainer: { loaderUnwrapped: number } }).serverContainer.loaderUnwrapped).toBe(2);
    expect(records.run.recordSchemaVersion).toBe(5);
    expect(recordText).not.toContain(FIXTURE_CONFIG);
  });
});
