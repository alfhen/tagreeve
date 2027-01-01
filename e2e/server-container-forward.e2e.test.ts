import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { standInContainerPath } from '../fixtures/site/src/index.ts';
import { DESTINATION_FAILURE_LINE, FIXTURE_AUTH, FIXTURE_CONFIG, FIXTURE_PINTEREST_TOKEN, SILENT_CREDENTIAL_MARKER, SILENT_FREE_TEXT, SILENT_LOGGED_HITS } from '../fixtures/site/src/stand-in-container.ts';
import { outDir, runCli, site, type CliRun } from './cli-helpers.ts';

// Intent: docs/plan-0.16.0.md C160 (issue #1902, from the 0.15.0-rc.1 field test): a server container whose Google
// load did not succeed, or never reached the proxy, must warn, and a server mustNot that passed on it reads WARN.
const FORWARD = 'builtin: serverContainerForward';
const SILENT = 'builtin: serverContainerSilent';
const REJECTED = 'builtin: serverContainerRejected';
const NOTE_MESSAGE = 'cannot evaluate: a Google load of the server container failed';
const SECOND_PROPERTY_RULE = /^mustNot: .*"tid":"G-PWTEST0002"/;
const BOTH = 'G-PWTEST0001,G-PWTEST0002';
const HITS = 3;
const OPTIONS = 'options: { seed: 1, network: server, serverHosts: [127.0.0.1], allowUnknownDestination: true, builtins: { possibleRealData: warn } }';
const scenarioFor = (start: string) =>
  `start: ${start}\nsteps:\n  - wait: "body[data-hits-done]"\nexpect:\n  must: []\n  mustNot:\n    - { vendor: ga4, sentBy: server, params: { tid: G-PWTEST0002 } }\n${OPTIONS}\n`;

type Answer = '200' | '500' | 'reset' | 'hold';
interface Upstream {
  destinations: string;
  answers: Record<string, Answer>;
}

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
  baseline?: { drift: boolean; warnings: string[]; serverContainer?: { destination: { run: number; baseline: number } } };
}

let upstream: http.Server;
let env: Record<string, string>;
const mode: Upstream = { destinations: BOTH, answers: {} };
const asked: string[] = [];
const held: http.ServerResponse[] = [];
let linkPath = '';
let pingsPath = '';

const summaryOf = (r: CliRun) => JSON.parse(r.stdout) as Summary;
const named = (r: CliRun, name: string) => summaryOf(r).results.filter((x) => x.expectation === name);
const runFile = (file: string, extra: string[] = []) => runCli(['run', file, '--site', site.url, '--out', outDir, '--server-container', ...extra], env);
const answersOf = (r: CliRun) => r.records!.run.serverContainer!.passThroughAnswers!;
const ruleOf = (r: CliRun) => summaryOf(r).results.find((x) => SECOND_PROPERTY_RULE.test(x.expectation))!;
const tids = (r: CliRun) => {
  const fromContainer = new Set(r.records!.requests.filter((q) => q.captured === 'serverContainer').map((q) => q.id));
  return r.records!.hits.filter((h) => h.vendor === 'ga4' && fromContainer.has(h.requestId)).map((h) => String(h.params.tid));
};

/** Sets what the test's own upstream answers for the next run. A destination not listed answers 200. */
function setUpstream(destinations: string, answers: Record<string, Answer> = {}): void {
  mode.destinations = destinations;
  mode.answers = answers;
  asked.length = 0;
}

beforeAll(async () => {
  upstream = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://upstream.invalid');
    if (url.pathname === '/server.js') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end(`// fake container file\ndestinations=${mode.destinations}`);
      return;
    }
    if (url.pathname !== '/s/gtag/destination') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('// fake google file');
      return;
    }
    const id = url.searchParams.get('id') ?? '';
    asked.push(id);
    const answer = mode.answers[id] ?? '200';
    if (answer === '500') res.writeHead(500, { 'content-type': 'text/plain' }).end('fake failure');
    else if (answer === 'reset') req.socket.destroy();
    else if (answer === 'hold') held.push(res);
    else res.writeHead(200, { 'content-type': 'text/plain' }).end('// fake destination file');
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  env = {
    TAGREEVE_TEST_SERVER_CONTAINER_CMD: standInContainerPath,
    TAGREEVE_TEST_SERVER_CONTAINER_UPSTREAM: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    TAGREEVE_SERVER_CONTAINER_CONFIG: FIXTURE_CONFIG,
  };
  linkPath = join(outDir, 'server-container-forward.yml');
  pingsPath = join(outDir, 'server-container-pings.yml');
  // after=1 makes the stand-in answer each hit once its calls are done, and the page sets data-hits-done after the last answer.
  await writeFile(linkPath, scenarioFor(`/server-container-link?n=${HITS}&after=1`));
  await writeFile(pingsPath, scenarioFor('/server-container-link?n=10&pings=13&after=1'));
}, 60_000);

afterAll(async () => {
  for (const res of held) res.destroy();
  await new Promise((resolve) => upstream?.close(resolve));
});

describe('a destination answered with an error status (C160-1, C160-5)', () => {
  let json: CliRun;
  let text: CliRun;
  let control: CliRun;
  let html = '';
  let recordText = '';

  beforeAll(async () => {
    setUpstream('G-PWTEST0001');
    control = await runFile(linkPath, ['--json']);
    setUpstream(BOTH, { 'G-PWTEST0002': '500' });
    json = await runFile(linkPath, ['--json']);
    const asked500 = asked.toSorted();
    text = await runFile(linkPath);
    expect(asked500).toEqual(['G-PWTEST0001', 'G-PWTEST0002']);
    const out = join(outDir, 'server-container-forward.html');
    const report = await runCli(['report', summaryOf(json).path, '--html', out]);
    expect(report.code, report.stderr).toBe(0);
    html = await readFile(out, 'utf8');
    recordText = await readFile(summaryOf(json).path, 'utf8');
  }, 300_000);

  test('the record counts one destination ok and one error status, and the counts add up to passThrough', () => {
    const container = json.records!.run.serverContainer!;
    // Counts only: three classes of four integers, and nothing a Google forward carried.
    expect(Object.keys(container.passThroughAnswers!).sort()).toEqual(['config', 'destination', 'serverjs']);
    for (const a of Object.values(container.passThroughAnswers!)) {
      expect(Object.keys(a).sort()).toEqual(['errorStatus', 'failed', 'ok', 'unanswered']);
      for (const n of Object.values(a)) expect(Number.isInteger(n)).toBe(true);
    }
    expect(JSON.stringify(container.passThroughAnswers)).not.toMatch(/G-PWTEST|googletagmanager|http/);
    expect(container.passThrough.destination).toBe(2);
    expect(container.passThroughAnswers!.destination).toEqual({ ok: 1, errorStatus: 1, failed: 0, unanswered: 0 });
    for (const [name, a] of Object.entries(container.passThroughAnswers!)) {
      expect(a.ok + a.errorStatus + a.failed + a.unanswered, name).toBe(container.passThrough[name as keyof typeof container.passThrough]);
    }
  });

  test('the stand-in called the first property and not the second, so the input is as claimed', () => {
    const sent = tids(json);
    expect(sent).toContain('G-PWTEST0001');
    expect(sent).not.toContain('G-PWTEST0002');
  });

  test('serverContainerForward warns with counts only, serverContainerSilent passes and the exit code is 0', () => {
    const [forward] = named(json, FORWARD);
    expect(named(json, FORWARD)).toHaveLength(1);
    expect(forward).toMatchObject({ pass: false, severity: 'warn' });
    expect(forward!.message).toBe(
      '1 of 2 destination loads the server container asked Google for did not succeed (error status: 1). A GA4 property whose destination did not load gets no calls. The record keeps fixed diagnostic categories and counts.',
    );
    expect(named(json, SILENT)[0]).toMatchObject({ pass: true });
    expect(named(json, REJECTED)[0]).toMatchObject({ pass: true });
    expect(json.code).toBe(0);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain(`WARN ${FORWARD}`);
  });

  test('the mustNot on the second property reads WARN with the note', () => {
    expect(ruleOf(json)).toMatchObject({ pass: false, severity: 'warn', note: 'serverContainerForward', message: NOTE_MESSAGE });
    const lines = text.stdout.split('\n');
    const at = lines.findIndex((l) => l.startsWith('  WARN mustNot:') && l.includes('G-PWTEST0002'));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(lines[at + 1]).toBe(`       note: ${NOTE_MESSAGE}`);
  });

  test('the report shows CANNOT EVALUATE for the rule', () => {
    const item = html.split('<li').find((part) => /<code>mustNot: [^<]*ga4[^<]*sentBy[^<]*server/.test(part));
    expect(item, 'the rule in the report').toBeDefined();
    expect(item).toContain('<span class="status">CANNOT EVALUATE</span>');
    expect(item).toMatch(/<span class="note">[^<]*a Google load of the server container failed/);
  });

  test('C160-5: the record keeps diagnostics as fixed categories, the failure category is there, and no secret or free text reaches any output', () => {
    const diagnostics = json.records!.run.serverContainer!.diagnostics!;
    // The control names one destination, so it differs by the second destination's start-up fetch (2 lines) and, for each hit, the failure line; the first SILENT_LOGGED_HITS hits add one free-text line. Each hit makes the same vendor calls in both runs.
    const extra = diagnostics.unrecognized! - control.records!.run.serverContainer!.diagnostics!.unrecognized!;
    expect(extra, 'the failure line and the free-text line count in the unrecognized category').toBe(2 + HITS + SILENT_LOGGED_HITS);
    for (const [category, count] of Object.entries(diagnostics)) {
      expect(['unclaimedRequest', 'tlsError', 'connectionError', 'proxyRefused', 'tagFailure', 'unrecognized']).toContain(category);
      expect(Number.isInteger(count)).toBe(true);
    }
    expect(sent(json)).toContain('G-PWTEST0001');
    const markers = [FIXTURE_CONFIG, FIXTURE_AUTH, FIXTURE_PINTEREST_TOKEN, 'pw-fixture-access-token', DESTINATION_FAILURE_LINE, 'Cannot read properties', "reading 'data'", SILENT_CREDENTIAL_MARKER, 'pw-fixture-proxy-cred', SILENT_FREE_TEXT, 'pw-free-text-marker', '/private/pw-path'];
    const proxyCredential = /tagreeve:[A-Za-z0-9_-]{32}@/;
    for (const out of [recordText, json.stdout, json.stderr, text.stdout, text.stderr, html]) {
      for (const marker of markers) expect(out).not.toContain(marker);
      expect(out).not.toMatch(proxyCredential);
    }
  });
});

const sent = (r: CliRun) => tids(r);

describe('a destination whose connection was reset, and one that was held (C160-2)', () => {
  let reset: CliRun;
  let heldRun: CliRun;
  let heldMs = 0;

  beforeAll(async () => {
    setUpstream(BOTH, { 'G-PWTEST0002': 'reset' });
    reset = await runFile(linkPath, ['--json']);
    setUpstream(BOTH, { 'G-PWTEST0002': 'hold' });
    const start = Date.now();
    heldRun = await runFile(linkPath, ['--json']);
    heldMs = Date.now() - start;
  }, 300_000);

  test('a reset counts one failed load and warns', () => {
    expect(answersOf(reset).destination).toEqual({ ok: 1, errorStatus: 0, failed: 1, unanswered: 0 });
    expect(named(reset, FORWARD)[0]).toMatchObject({ pass: false, severity: 'warn' });
    expect(named(reset, FORWARD)[0]!.message).toContain('1 of 2 destination loads the server container asked Google for did not succeed (no answer: 1).');
    expect(ruleOf(reset)).toMatchObject({ note: 'serverContainerForward' });
    expect(reset.code).toBe(0);
  });

  test('a held answer is one load with no success, and the CLI ends before the upstream releases it', () => {
    const destination = answersOf(heldRun).destination;
    expect(destination.ok).toBe(1);
    expect(destination.failed + destination.unanswered).toBe(1);
    expect(named(heldRun, FORWARD)[0]).toMatchObject({ pass: false, severity: 'warn' });
    expect(ruleOf(heldRun)).toMatchObject({ note: 'serverContainerForward' });
    expect(held, 'the upstream still holds the answer').toHaveLength(1);
    expect(held[0]!.writableEnded).toBe(false);
    expect(heldRun.code).toBe(0);
    expect(heldMs, 'the forward limit is 30 s').toBeLessThan(25_000);
  });
});

describe('every load answered 200 (C160-3)', () => {
  let json: CliRun;

  beforeAll(async () => {
    setUpstream(BOTH);
    json = await runFile(linkPath, ['--json']);
  }, 180_000);

  test('all counts are ok, the check passes with no note, and the field is present', () => {
    expect(asked.toSorted()).toEqual(['G-PWTEST0001', 'G-PWTEST0002']);
    expect(answersOf(json)).toEqual({
      serverjs: { ok: 0, errorStatus: 0, failed: 0, unanswered: 0 },
      config: { ok: 1, errorStatus: 0, failed: 0, unanswered: 0 },
      destination: { ok: 2, errorStatus: 0, failed: 0, unanswered: 0 },
    });
    expect(named(json, FORWARD)).toEqual([expect.objectContaining({ pass: true, message: 'All 3 Google loads of the server container succeeded.' })]);
    expect(named(json, FORWARD)[0]!.note).toBeUndefined();
    expect(tids(json)).toEqual(expect.arrayContaining(['G-PWTEST0001', 'G-PWTEST0002']));
    expect(summaryOf(json).results.every((r) => r.note !== 'serverContainerForward')).toBe(true);
  });
});

describe('a destination load that never reached the proxy (C160-4)', () => {
  let recordA: string;
  let recordB: string;
  let one: CliRun;
  let oneText: CliRun;
  let oneNoBaseline: CliRun;
  let baselinePath = '';
  let differPath = '';
  let differErr = '';
  let suiteRun: CliRun;
  let suiteFolder = '';
  const warning = "The server container asked Google for 1 destination; the baseline's records asked for 2.";
  const save = (args: string[]) => runCli(['baseline', 'save', ...args]);

  beforeAll(async () => {
    setUpstream(BOTH);
    recordA = summaryOf(await runFile(linkPath, ['--json'])).path;
    recordB = summaryOf(await runFile(linkPath, ['--json'])).path;
    baselinePath = join(outDir, 'forward-baseline.json');
    const saved = await save([recordA, baselinePath, '--with', recordB]);
    expect(saved.code, saved.stderr).toBe(0);
    setUpstream('G-PWTEST0001');
    one = await runFile(linkPath, ['--json', '--baseline', baselinePath]);
    oneText = await runFile(linkPath, ['--baseline', baselinePath]);
    oneNoBaseline = await runFile(linkPath, ['--json']);
    const oneRecord = summaryOf(oneNoBaseline).path;
    differPath = join(outDir, 'forward-differ.json');
    const differ = await save([recordA, differPath, '--with', oneRecord]);
    expect(differ.code, differ.stderr).toBe(0);
    differErr = differ.stderr;

    suiteFolder = join(outDir, 'forward-suite');
    await mkdir(join(suiteFolder, 'scenarios'), { recursive: true });
    await mkdir(join(suiteFolder, 'baselines'), { recursive: true });
    await copyFile(linkPath, join(suiteFolder, 'scenarios', 'server-container-forward.yml'));
    const suiteSaved = await save([recordA, join(suiteFolder, 'baselines', 'server-container-forward.json'), '--with', recordB]);
    expect(suiteSaved.code, suiteSaved.stderr).toBe(0);
    suiteRun = await runCli(['suite', join(suiteFolder, 'scenarios'), '--site', site.url, '--out', join(suiteFolder, 'out'), '--server-container', '--json', '--baseline', join(suiteFolder, 'baselines')], env);
  }, 600_000);

  test('the baseline from two two-destination records keeps the count, and one from records that differ keeps none and warns at save', async () => {
    expect(JSON.parse(await readFile(baselinePath, 'utf8')).serverContainer).toEqual({ destination: 2 });
    expect(JSON.parse(await readFile(differPath, 'utf8')).serverContainer).toBeUndefined();
    expect(differErr).toContain("The records differ in the server container's destination loads (1, 2); the baseline keeps none.");
  });

  test('run --baseline with one destination prints the warning, carries both counts, has drift 0 and exit 0', () => {
    expect(answersOf(one).destination).toEqual({ ok: 1, errorStatus: 0, failed: 0, unanswered: 0 });
    expect(one.records!.run.serverContainer!.passThrough.destination).toBe(1);
    expect(summaryOf(one).baseline).toMatchObject({ drift: false, serverContainer: { destination: { run: 1, baseline: 2 } } });
    expect(summaryOf(one).baseline!.warnings).toContain(warning);
    expect(oneText.stdout).toContain(`  Warning: ${warning}`);
    expect(one.code).toBe(0);
    expect(oneText.code).toBe(0);
    expect(named(one, FORWARD)[0]).toMatchObject({ pass: true });
  });

  test('suite --baseline prints the warning for the cell, and its own result carries both counts with exit 0', () => {
    expect(suiteRun.stderr).toContain(warning);
    const manifest = JSON.parse(suiteRun.stdout) as { cells: { exitCode: number; baseline?: { drift: boolean; serverContainer?: { destination: { run: number; baseline: number } } } }[] };
    expect(manifest.cells).toHaveLength(1);
    expect(manifest.cells[0]!.baseline).toMatchObject({ drift: false, serverContainer: { destination: { run: 1, baseline: 2 } } });
    expect(manifest.cells[0]!.exitCode).toBe(0);
    expect(suiteRun.code).toBe(0);
  });

  test('without a baseline nothing warns about the missing load', () => {
    expect(oneNoBaseline.records!.run.serverContainer!.passThrough.destination).toBe(1);
    expect(named(oneNoBaseline, FORWARD)[0]).toMatchObject({ pass: true });
    expect(summaryOf(oneNoBaseline).baseline).toBeUndefined();
    expect(oneNoBaseline.stdout + oneNoBaseline.stderr).not.toContain('asked Google for');
    expect(oneNoBaseline.code).toBe(0);
  });
});

describe('GTM diagnostic pings (C160-6)', () => {
  let json: CliRun;

  beforeAll(async () => {
    setUpstream(BOTH);
    json = await runFile(pingsPath, ['--json']);
  }, 180_000);

  test('serverContainerRejected passes, leaves the pings out and names how many', () => {
    const pings = json.records!.requests.filter((r) => r.captured === undefined && new URL(r.url).pathname === '/a');
    expect(pings, 'the page sent the pings').toHaveLength(13);
    expect(named(json, REJECTED)).toEqual([expect.objectContaining({ pass: true, message: '0 of 10 requests to the server container were rejected (13 GTM diagnostic pings left out).' })]);
  });
});
