import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { CUSTOM_URL, FIXTURE_AUTH, FIXTURE_CONFIG, FIXTURE_PINTEREST_TOKEN, SILENT_CREDENTIAL_MARKER, SILENT_DIAGNOSTIC_LINE, SILENT_FREE_TEXT } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, site, type CliRun } from './cli-helpers.ts';

// Intent: 0.14.2 field test (#1879) and docs/plan-0.15.0.md S150-1 to S150-3 and S150-6: a container that answers and
// sends no vendor call warns, its server mustNot reads cannot evaluate, and no log text reaches the record or a report.
const NAME = 'builtin: serverContainerSilent';
const HITS = 5;
const MESSAGE = 'cannot evaluate: the server container sent no vendor call';
const SERVER_MUSTNOT = /^mustNot: .*"vendor":"meta-capi".*"sentBy":"server"/;
const OPTIONS = 'options: { seed: 1, network: server, serverHosts: [127.0.0.1], allowUnknownDestination: true, builtins: { possibleRealData: warn';
const CONFIG = FIXTURE_CONFIG;

interface Result {
  expectation: string;
  pass: boolean;
  severity: string;
  message?: string;
  note?: string;
  evidence: string[];
}
interface Summary {
  path: string;
  results: Result[];
}

let upstream: http.Server;
let env: Record<string, string>;
const paths = { none: '', ga4: '', custom: '', failing: '' };

const summaryOf = (r: CliRun) => JSON.parse(r.stdout) as Summary;
const silentOf = (r: CliRun) => summaryOf(r).results.filter((x) => x.expectation === NAME);
const runFile = (file: string, extra: string[] = []) => runCli(['run', file, '--site', site.url, '--out', outDir, '--server-container', ...extra], env);
// after=1 makes the stand-in answer each hit only once its calls are done, and the page sends the next hit after the answer. The page sets data-hits-done after the last answer, and the scenario waits for it, so the run does not end before the batch whatever the machine's speed.
const scenarioFor = (send: string, extra = '') =>
  `start: /server-container-link?n=${HITS}&send=${send}&after=1\nsteps:\n  - wait: "body[data-hits-done]"\nexpect:\n  must: []\n  mustNot:\n    - { vendor: meta-capi, event: purchase, sentBy: server }\n${OPTIONS}${extra} } }\n`;

beforeAll(async () => {
  upstream = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end('// fake google file'));
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  env = {
    TAGREEVE_TEST_SERVER_CONTAINER_CMD: standInContainerPath,
    TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    TAGREEVE_SERVER_CONTAINER_CONFIG: CONFIG,
  };
  for (const [key, send, extra] of [['none', 'none', ''], ['ga4', 'ga4', ''], ['custom', 'custom', ''], ['failing', 'none', ', serverContainerSilent: fail']] as const) {
    paths[key] = join(outDir, `silent-${key}.yml`);
    await writeFile(paths[key], scenarioFor(send, extra));
  }
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => upstream?.close(resolve));
});

describe('a container that sends no vendor call (S150-1)', () => {
  let json: CliRun;
  let text: CliRun;
  let html = '';
  let recordText = '';

  beforeAll(async () => {
    json = await runFile(paths.none, ['--json']);
    text = await runFile(paths.none);
    const out = join(outDir, 'server-container-silent.html');
    const report = await runCli(['report', summaryOf(json).path, '--html', out]);
    expect(report.code, report.stderr).toBe(0);
    html = await readFile(out, 'utf8');
    recordText = await readFile(summaryOf(json).path, 'utf8');
  }, 240_000);

  test('one WARN result with counts only, and exit 0', () => {
    const results = silentOf(json);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ pass: false, severity: 'warn' });
    expect(results[0]!.message).toMatch(new RegExp(`^The server container answered ${HITS} of ${HITS} browser requests and sent no vendor call that Tagreeve decodes \\(0 other calls\\)\\. The record keeps fixed diagnostic categories and counts\\.$`));
    expect(results[0]!.evidence).toHaveLength(HITS);
    expect(json.code).toBe(0);
    expect(text.stdout).toContain(`WARN ${NAME}`);
  });

  test('the server mustNot reads WARN with the note', () => {
    const rule = summaryOf(json).results.filter((r) => SERVER_MUSTNOT.test(r.expectation));
    expect(rule).toHaveLength(1);
    expect(rule[0]).toMatchObject({ pass: false, severity: 'warn', note: 'serverContainerSilent', message: MESSAGE });
    const lines = text.stdout.split('\n');
    const at = lines.findIndex((l) => l.startsWith('  WARN mustNot:') && l.includes('"sentBy":"server"'));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(lines[at + 1]).toBe(`       note: ${MESSAGE}`);
  });

  test('the record holds the fixed category the stand-in line maps to, with its count, and nothing but counts', () => {
    const diagnostics = json.records!.run.serverContainer!.diagnostics!;
    expect(diagnostics).toBeDefined();
    // S150-1: the stand-in logs the known line twice for five hits, so the count is not the hit count.
    expect(diagnostics.unclaimedRequest).toBe(2);
    for (const [category, count] of Object.entries(diagnostics)) {
      expect(['unclaimedRequest', 'tlsError', 'connectionError', 'proxyRefused', 'tagFailure', 'unrecognized']).toContain(category);
      expect(Number.isInteger(count)).toBe(true);
    }
    expect(json.records!.run.recordSchemaVersion).toBe(5);
  });

  test('the report shows CANNOT EVALUATE for the rule', () => {
    const item = html.split('<li').find((part) => /<code>mustNot: [^<]*meta-capi[^<]*sentBy[^<]*server/.test(part));
    expect(item, 'the server mustNot in the report').toBeDefined();
    expect(item).toContain('<span class="status">CANNOT EVALUATE</span>');
    expect(item).toMatch(/<span class="note">[^<]*the server container sent no vendor call/);
  });

  test('S150-6: no fixture secret, path or free-text line reaches the record, stdout, --json or the report', () => {
    const markers = [SILENT_CREDENTIAL_MARKER, 'pw-fixture-proxy-cred', FIXTURE_AUTH, FIXTURE_PINTEREST_TOKEN, 'pw-fixture-access-token', CONFIG, SILENT_FREE_TEXT, 'pw-free-text-marker', '/private/pw-path', SILENT_DIAGNOSTIC_LINE, 'No client claimed'];
    // The proxy credential is 24 random bytes in base64url, in the userinfo of the proxy URL the container is given.
    const proxyCredential = /tagreeve:[A-Za-z0-9_-]{32}@/;
    expect(`Proxy http://tagreeve:${randomBytes(24).toString('base64url')}@127.0.0.1:3128/`).toMatch(proxyCredential);
    expect(SILENT_CREDENTIAL_MARKER).toMatch(/^tagreeve:[A-Za-z0-9_-]{32}@$/);
    for (const [where, shown] of [['record', recordText], ['--json', json.stdout], ['--json stderr', json.stderr], ['text stdout', text.stdout], ['text stderr', text.stderr], ['report', html]] as const) {
      for (const marker of markers) expect(shown, `${marker} in ${where}`).not.toContain(marker);
      expect(shown, `a proxy credential in ${where}`).not.toMatch(proxyCredential);
    }
  });

  test('severity fail exits 1 on that result alone', async () => {
    const strict = await runFile(paths.failing, ['--json']);
    expect(strict.code).toBe(1);
    expect(summaryOf(strict).results.filter((r) => !r.pass && r.severity === 'fail').map((r) => r.expectation)).toEqual([NAME]);
  }, 120_000);
});

describe('a container that sends one GA4 call per hit (S150-2)', () => {
  let json: CliRun;
  beforeAll(async () => {
    json = await runFile(paths.ga4, ['--json']);
  }, 120_000);

  test('the check passes and names the count, and the mustNot passes', () => {
    const [silent] = silentOf(json);
    expect(silentOf(json)).toHaveLength(1);
    expect(silent).toMatchObject({ pass: true, message: `The server container sent ${HITS} vendor calls.` });
    const rule = summaryOf(json).results.find((r) => SERVER_MUSTNOT.test(r.expectation))!;
    expect(rule.pass).toBe(true);
    expect(rule.note).toBeUndefined();
  });

  // Intent: docs/plan-0.16.0.md C160 keeps diagnostics on every container run that counted a line, not only on a silent one.
  test('the record keeps diagnostics as counts of fixed categories', () => {
    const diagnostics = json.records!.run.serverContainer!.diagnostics!;
    expect(Object.keys(diagnostics).length).toBeGreaterThan(0);
    for (const [category, count] of Object.entries(diagnostics)) {
      expect(['unclaimedRequest', 'tlsError', 'connectionError', 'proxyRefused', 'tagFailure', 'unrecognized']).toContain(category);
      expect(Number.isInteger(count)).toBe(true);
    }
  });
});

describe('a container that sends one call no decoder reads per hit (S150-3)', () => {
  test('the check warns and counts the other calls', async () => {
    const json = await runFile(paths.custom, ['--json']);
    const [silent] = silentOf(json);
    expect(silent).toMatchObject({ pass: false, severity: 'warn' });
    expect(silent!.message).toContain(`answered ${HITS} of ${HITS} browser requests`);
    const calls = json.records!.requests.filter((r) => r.captured === 'serverContainer');
    expect(calls.filter((r) => r.url.startsWith(CUSTOM_URL))).toHaveLength(HITS);
    expect(silent!.message).toContain(`(${calls.length} other calls).`);
    expect(calls).toHaveLength(HITS);
    expect(json.code).toBe(0);
  }, 120_000);
});
