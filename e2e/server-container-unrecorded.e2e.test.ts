import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Summary } from '../packages/cli/src/summary.ts';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { FIXTURE_CONFIG } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, scenario, site, type CliRun } from './cli-helpers.ts';

// L160-7. The stand-in calls every 40 ms, so the recorder stops at its 5 s limit and the calls that follow, up to the
// container's kill, are late. How many fit in that gap depends on how long the browser takes to close, so the tests
// check for at least one, and the forward-only run shows that a Google load is never counted.
let upstream: http.Server;
let env: Record<string, string>;
let json: CliRun;
let text: CliRun;

beforeAll(async () => {
  upstream = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end('// fake google file'));
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  env = {
    TAGREEVE_TEST_SERVER_CONTAINER_CMD: standInContainerPath,
    TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    TAGREEVE_SERVER_CONTAINER_CONFIG: FIXTURE_CONFIG,
  };
  const args = ['run', scenario('server-container-unrecorded'), '--site', site.url, '--out', outDir, '--server-container'];
  json = await runCli([...args, '--json'], env);
  text = await runCli(args, env);
}, 120_000);

afterAll(async () => {
  await new Promise((resolve) => upstream?.close(resolve));
});

const container = () => json.records!.run.serverContainer!;
const lateOf = (run: CliRun) => run.records!.run.serverContainer!.unrecorded!.late;

describe('vendor calls after the recording stopped', () => {
  test('the record counts them, and holds only the calls made before the stop', () => {
    expect(lateOf(json)).toBeGreaterThanOrEqual(1);
    expect(container().unrecorded!.incomplete).toBe(0);
    const recorded = json.records!.requests.filter((r) => r.captured === 'serverContainer');
    expect(container().requests).toBe(recorded.length);
  });

  test('--json carries the counts and the text line names them', () => {
    const summary = JSON.parse(json.stdout) as Summary;
    expect(summary.serverContainer?.unrecorded).toEqual(container().unrecorded);
    const line = text.stdout.split('\n').find((l) => l.startsWith('Server container:')) ?? '';
    expect(line).toMatch(/; \d+ calls? after the recording stopped, not recorded/);
    expect(line).not.toContain('cut off');
  });

  test('the field holds counts only', () => {
    expect(Object.keys(container().unrecorded!).sort()).toEqual(['incomplete', 'late']);
  });

  test('no check, result or exit code changes', () => {
    expect(json.code).toBe(0);
    expect(text.code).toBe(0);
  });
});

describe('Google loads after the recording stopped', () => {
  test('are forwards, and count no late call', async () => {
    const forwardOnly = await runCli(['run', scenario('server-container-unrecorded-forward'), '--site', site.url, '--out', outDir, '--server-container', '--json'], env);
    const record = forwardOnly.records!.run.serverContainer!;
    expect(record.passThrough.destination).toBeGreaterThan(2);
    expect(record.unrecorded).toEqual({ late: 0, incomplete: 0 });
  }, 120_000);
});
