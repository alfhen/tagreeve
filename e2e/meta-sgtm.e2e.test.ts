import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Hit, Request, RunRecords } from '../packages/core/src/index.ts';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { FIXTURE_CONFIG } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, scenario, site, type CliRun } from './cli-helpers.ts';

const EVENT_ID = 'pw-event-12345678';
const FBP = 'fb.1.1700000000.TEST-FBP-AAAA';
const FBC = 'fb.1.1700000000.TEST-FBC-AAAA';

const pathOf = (r: Request) => new URL(r.url).pathname;
const payloadOf = (r: Request): Record<string, unknown> | undefined => {
  const a = new URL(r.url).searchParams.get('a');
  return a ? (JSON.parse(Buffer.from(a, 'base64').toString('utf8')) as Record<string, unknown>) : undefined;
};
const browserOnly = (records: RunRecords) => records.requests.filter((r) => !r.captured);

interface Four {
  shop: Request;
  host: Request;
  noMeta: Request;
  search: Request;
}

/** The four `/s` requests of the page, found by what they are, with a check that each is there once. */
function fourOf(records: RunRecords): Four {
  const requests = browserOnly(records).filter((r) => pathOf(r).endsWith('/s'));
  expect(requests).toHaveLength(4);
  const find = (test: (r: Request) => boolean) => {
    const found = requests.filter(test);
    expect(found).toHaveLength(1);
    return found[0]!;
  };
  const hasMeta = (r: Request) => payloadOf(r)?.meta_data !== undefined;
  return {
    shop: find((r) => r.url.startsWith(site.url) && pathOf(r) === '/s' && hasMeta(r)),
    host: find((r) => r.url.startsWith(site.sgtmUrl) && pathOf(r) === '/pwpath/s' && hasMeta(r)),
    noMeta: find((r) => r.url.startsWith(site.url) && pathOf(r) === '/s' && payloadOf(r) !== undefined && !hasMeta(r)),
    search: find((r) => new URL(r.url).searchParams.get('q') === 'shoes'),
  };
}

const statusOf = (records: RunRecords, r: Request) => records.responses.find((s) => s.requestId === r.id)?.status;
const hitsOf = (records: RunRecords, r: Request): Hit[] => records.hits.filter((h) => h.requestId === r.id);

function expectLookAlikes(records: RunRecords, four: Four): void {
  for (const r of [four.noMeta, four.search]) {
    expect(r.outcome).toBe('passed');
    expect(statusOf(records, r)).toBe(404);
    expect(hitsOf(records, r)).toEqual([]);
  }
}

describe('stub mode', () => {
  let json: CliRun;
  let text: CliRun;
  let before: number;

  beforeAll(async () => {
    before = site.sgtmRequests.length;
    json = await runCli(['run', scenario('meta-sgtm'), '--site', site.url, '--out', outDir, '--json']);
    text = await runCli(['run', scenario('meta-sgtm'), '--site', site.url, '--out', outDir]);
  }, 300_000);

  test('the two Meta web tag requests are stubbed and give one meta-sgtm hit each', () => {
    const records = json.records!;
    const four = fourOf(records);
    const sgtm = records.hits.filter((h) => h.vendor === 'meta-sgtm');
    expect(sgtm).toHaveLength(2);
    for (const r of [four.shop, four.host]) {
      expect(r.outcome).toBe('stubbed');
      expect(statusOf(records, r)).toBe(200);
      expect(hitsOf(records, r).map((h) => h.vendor)).toEqual(['meta-sgtm']);
      expect(payloadOf(r)).toMatchObject({ event_name: 'InitiateCheckout', event_id: EVENT_ID });
    }
    expect(sgtm.map((h) => h.requestId).sort()).toEqual([four.shop.id, four.host.id].sort());
  });

  test('the two look-alike requests pass through to the shop with no hit', () => {
    expectLookAlikes(json.records!, fourOf(json.records!));
  });

  test('the mock host got the control request and not the stubbed one', () => {
    const entries = site.sgtmRequests.slice(before);
    expect(entries).toContain('GET /pwcontrol');
    expect(entries.some((e) => e.endsWith('/pwpath/s'))).toBe(false);
  });

  test('no payload value is in the output of a text or a json run', () => {
    const four = fourOf(json.records!);
    const encoded = new URL(four.shop.url).searchParams.get('a')!;
    const payload = JSON.stringify(payloadOf(four.shop));
    for (const value of [EVENT_ID, FBP, FBC]) expect(payload).toContain(value);
    expect(four.shop.url).toContain(encodeURIComponent(encoded));
    for (const run of [json, text]) {
      for (const value of [EVENT_ID, FBP, FBC, encoded, encodeURIComponent(encoded)]) {
        expect(run.stdout).not.toContain(value);
        expect(run.stderr).not.toContain(value);
      }
    }
    expect(text.stdout).toMatch(/^\s*meta-sgtm:/m);
  });
});

describe('server mode with a local container and a serverHosts path prefix', () => {
  let upstream: http.Server;
  let json: CliRun;
  let before: number;

  beforeAll(async () => {
    upstream = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('// fake google file');
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const env = {
      TAGREEVE_TEST_SERVER_CONTAINER_CMD: standInContainerPath,
      TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      TAGREEVE_SERVER_CONTAINER_CONFIG: FIXTURE_CONFIG,
      TAGREEVE_TEST_GTM_ORIGIN: site.containerUrl,
    };
    before = site.sgtmRequests.length;
    json = await runCli(['run', scenario('meta-sgtm'), '--site', site.url, '--out', outDir, '--network', 'server', '--server-container', '--json'], env);
  }, 300_000);

  afterAll(async () => {
    await new Promise((resolve) => upstream?.close(resolve));
  });

  test('the request under the prefix is answered by the container and gives one meta-sgtm hit', () => {
    const records = json.records!;
    const four = fourOf(records);
    const entries = site.sgtmRequests.slice(before);
    expect(entries).toContain('GET /pwcontrol');
    expect(four.host.outcome).toBe('stubbed');
    expect(statusOf(records, four.host)).toBe(404);
    expect(entries.some((e) => e.endsWith('/pwpath/s'))).toBe(false);
    const hits = records.hits.filter((h) => h.vendor === 'meta-sgtm' && h.requestId === four.host.id);
    expect(hits).toHaveLength(1);
  });

  test('the request on the shop origin is stubbed locally, and the look-alikes pass through', () => {
    const records = json.records!;
    const four = fourOf(records);
    expect(four.shop.outcome).toBe('stubbed');
    expect(statusOf(records, four.shop)).toBe(200);
    expect(hitsOf(records, four.shop).map((h) => h.vendor)).toEqual(['meta-sgtm']);
    expectLookAlikes(records, four);
  });
});
