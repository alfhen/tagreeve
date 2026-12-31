import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { canaryValues, CANARY_NAMES, fillVars, jsonLine, jsonText, bareHost, parseServerHostEntry, readRun, serverHostOf, VarCycleError, type Canary, type TagreeveRecord, type Result, type Run, type RunRecords } from '@tagreeve/core';
import { parseTrackerList, type TrackerEntry } from '@tagreeve/decoders';
import { DEFAULT_GRACE_MS, evaluate, type ExceptionReport, hostMatches, isLoopbackPattern, mergeOptions, parseScenario, REJECT_CELL_SENTENCE, ScenarioError, serverHostRequestCount, type Scenario, type Viewport } from '@tagreeve/expect';
import {
  CONFIG_ENV,
  defaultServerContainerImage,
  GtmOverrideError,
  GtmOverrideFailure,
  loadContainerConfig,
  resolveStandInCommand,
  resolveUpstreamOrigin,
  checkServerContainerHost,
  ServerContainerError,
  ServerContainerFailure,
  ServerContainerUsageError,
  parseGtmOverride,
  parseTestGtmOrigin,
  recordScenario,
  BrowserMissingError,
  Scrubber,
  StepError,
  TEST_GTM_ORIGIN_ENV,
  TEST_LOOPBACK_IS_HOSTED_ENV,
  loopbackIsHostedForTests,
  type ConfigSource,
  type GtmOverrideInput,
  type HitWaitFailure,
  type TestPayment,
} from '@tagreeve/recorder';
import { BaselineError, baselineFileName, compareBaseline, readBaseline, type BaselineFile } from './baseline.ts';
import { DEFAULT_BASELINES, resolveAutoconsentRules, resolveTrackerList, type DefaultUsed } from './defaults.ts';
import { warnIfNotIgnored } from './git-ignore.ts';
import { buildIdentityOut, checkIdentityOutPath, writeIdentityOut } from './identity-out.ts';
import { resolveRunFolder } from './out-dir.ts';
import { NET_LOG_NEEDS_LIVE, UsageError, type Network, type RunArgs, type SuiteArgs } from './args.ts';
import { ALLOW_TEST_PAYMENT_NEEDS_SITE, loadProjectConfig, ProjectConfigLoadError, siteMissingMessage, type LoadedConfig } from './project-config.ts';
import { applyBaseline, buildSummary, exitCodeFor, formatSummary, maskCanaries, type Summary } from './summary.ts';
import { acceptsDeclaration, checkTestPaymentGates, testPaymentHostsPath } from './test-payment-hosts.ts';
import { readVersion } from './version.ts';

export interface Io {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}


function allRecords(records: RunRecords): TagreeveRecord[] {
  const { run, truncatedAtLine, ...rest } = records;
  void truncatedAtLine;
  return [run, ...Object.values(rest).flat()];
}

export async function readGtmOverride(path: string, label: string = path): Promise<GtmOverrideInput> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new GtmOverrideError(`Cannot read ${label}: ${error instanceof Error ? (error as NodeJS.ErrnoException).code : 'unknown error'}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // The parser's message can quote the file, which holds the auth value.
    throw new GtmOverrideError(`${label} is not valid JSON`);
  }
  return parseGtmOverride(json);
}

export async function readTrackerList(path: string): Promise<TrackerEntry[]> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
  try {
    return parseTrackerList(json);
  } catch (error) {
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export interface RunSpec {
  parsed: Scenario;
  /** Written to `Run.scenario`. */
  scenarioName: string;
  network: Network;
  site: string;
  out: string;
  /** From `--label`. Written to `Run.label`. */
  label?: string;
  /** Set by `suite --stores`. Written to `Run.store`. */
  store?: string;
  /** Set by `suite --consent`. Written to `Run.consentCell` and put in the record's file name. */
  consentCell?: NonNullable<Run['consentCell']>;
  seed: number | undefined;
  headed: boolean;
  /** From `--viewport`. It wins over `options.viewport`. */
  viewport?: Viewport;
  netLog: boolean;
  autoconsentRules: string[];
  trackers: TrackerEntry[];
  gtmOverride: GtmOverrideInput | undefined;
  /** Set once the allow flag and the allowlist file have passed. */
  testPayment?: TestPayment;
  /** Set once `--server-container` has passed its checks. */
  serverContainer?: { configSource: ConfigSource; image: string };
  /** Set by `suite`: stored on the record, which is renamed to `<fileStem>.<variant>.jsonl` in `out`. */
  variant?: { name: string; fileStem: string };
}

/** Why a run that started did not finish. A fixed code, never an error message, since a message can hold a URL or a value. */
export const FAILURE_REASONS = ['hitWaitTimeout', 'stepFailed', 'gtmOverride', 'serverContainer', 'browserMissing', 'runFailed'] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export interface RunFailure {
  reason: FailureReason;
  /** The step label, which the scenario parser limits to letters, digits, dots, dashes and underscores. */
  step?: string;
  /** The hit wait that timed out: its lists as written and the limit in ms it ran under. */
  wait?: HitWaitFailure;
}

/** Redacts the free values of a failure. The keys and `reason` are the output's contract, so a GTM auth that matches one of them must not rewrite it. */
export function redactFailure(failure: RunFailure, scrubber: Scrubber): RunFailure {
  const { reason, step, wait } = failure;
  const list = (items: string[]) => items.map((item) => scrubber.text(item));
  return {
    reason,
    ...(step !== undefined && { step: scrubber.text(step) }),
    ...(wait && { wait: { vendor: list(wait.vendor), ...(wait.event && { event: list(wait.event) }), ...(wait.host && { host: list(wait.host) }), timeoutMs: wait.timeoutMs } }),
  };
}

function failureOf(error: unknown): RunFailure {
  if (error instanceof BrowserMissingError) return { reason: 'browserMissing' };
  if (error instanceof StepError) {
    return error.wait ? { reason: 'hitWaitTimeout', step: error.label, wait: error.wait } : { reason: 'stepFailed', step: error.label };
  }
  if (error instanceof GtmOverrideFailure) return { reason: 'gtmOverride' };
  if (error instanceof ServerContainerFailure) return { reason: 'serverContainer' };
  return { reason: 'runFailed' };
}

export interface RunOutcome {
  /** 0 pass, 1 an expectation or built-in check failed or a `wait: { hit }` step timed out, 2 the run did not finish. */
  code: 0 | 1 | 2;
  path?: string;
  summary?: Summary;
  /** Set when the run failed: code 2, or code 1 after a `wait: { hit }` timeout. Already scrubbed. */
  error?: string;
  /** Set when the run had a server container with no error and no request reached it. Already free of URLs. */
  serverContainerWarning?: string;
  /** Set when a run that started failed, with `error`. Not set for a usage error before the run. */
  failure?: RunFailure;
}

/** The warning for a run whose server container got no request, or undefined. It names the `serverHosts` patterns only. */
export function idleContainerWarning(records: Pick<RunRecords, 'run' | 'requests'>, serverHosts: readonly string[]): string | undefined {
  const { run } = records;
  if (!run.serverContainer || run.serverContainer.error) return undefined;
  if (serverHostRequestCount(records.requests, serverHosts) > 0) return undefined;
  const many = serverHosts.length > 1;
  const reject = run.consentCell === 'reject' ? ` ${REJECT_CELL_SENTENCE}` : '';
  return `No request reached the server container. No request to serverHosts (${serverHosts.join(', ')}) was routed to it. Check that the site still sends to ${many ? 'those hosts' : 'that host'}.${reject}`;
}

/**
 * The first bare `serverHosts` entry whose host pattern matches the site's host, or undefined. Under `--server-container` such an
 * entry would send every request to the site to the local container. An entry with a prefix never matches.
 */
export function siteHostServerEntry(serverHosts: readonly string[], siteUrl: string): string | undefined {
  let siteHost: string;
  try {
    siteHost = bareHost(new URL(siteUrl).hostname);
  } catch {
    return undefined;
  }
  return serverHosts.find((entry) => {
    const parsed = parseServerHostEntry(entry);
    return parsed !== undefined && parsed.prefix === undefined && hostMatches(siteHost, [bareHost(parsed.host)]);
  });
}

/** Writes the refusal and returns true when `--server-container` is set and a bare entry names the site host. The message holds the entry as written and no part of the site URL but its host, which is the entry's own match. */
export function refuseSiteHostEntry(args: Pick<RunArgs | SuiteArgs, 'serverContainer'>, serverHosts: readonly string[], siteUrl: string, io: Io): boolean {
  if (!args.serverContainer) return false;
  const entry = siteHostServerEntry(serverHosts, siteUrl);
  if (entry === undefined) return false;
  io.stderr(
    `options.serverHosts lists the site host ${entry} without a path. --server-container would send every request to the site, the cart included, to the local container. Name the path the container is served under, such as ${entry}/path.\n`,
  );
  return true;
}

/** Applies the network rules shared by `run` and `suite`. Returns undefined after writing the reason to stderr. */
export function resolveNetwork(args: Pick<RunArgs, 'network' | 'netLog' | 'serverContainer'>, parsed: Scenario, io: Io, configPath?: string): Network | undefined {
  const where = configPath === undefined ? 'in the scenario' : `in the scenario or in ${configPath}`;
  const networkMode = args.network ?? parsed.options.network ?? 'stub';
  if (networkMode !== 'stub' && parsed.steps.some((s) => s.kind === 'mutatePushes')) {
    io.stderr(`A mutatePushes step needs network mode "stub", not "${networkMode}": the step is for the recorded run of a test, where known vendor hits are answered by the recorder.\n`);
    return undefined;
  }
  const serverHosts = parsed.options.serverHosts ?? [];
  if (args.serverContainer && networkMode !== 'server') {
    io.stderr(`--server-container needs --network server and options.serverHosts ${where}: the hits to those hosts are what the container receives.\n`);
    return undefined;
  }
  if (networkMode === 'server') {
    if (serverHosts.length === 0) {
      io.stderr(`Network mode "server" needs options.serverHosts ${where}: the hosts whose requests pass through, such as sgtm.example.com.\n`);
      return undefined;
    }
  }
  if (args.netLog && networkMode !== 'live') {
    io.stderr(`${NET_LOG_NEEDS_LIVE}\n`);
    return undefined;
  }
  return networkMode;
}

/** Prints the server mode and live mode warnings. Called right before the recording starts, so a refusal never follows a warning. */
export function warnNetwork(args: { network?: Network; serverContainer?: boolean }, parsed: Scenario, io: Io): void {
  const networkMode = args.network ?? parsed.options.network ?? 'stub';
  if (networkMode === 'server') {
    const hosted = (parsed.options.serverHosts ?? []).filter((host) => !isLoopbackPattern(serverHostOf(host)));
    if (hosted.length) {
      io.stderr(
        args.serverContainer
          ? `Warning: server mode. Of the requests to ${hosted.join(', ')}, library loads and script, stylesheet, font and document loads reach the network. The other requests go to the local container.\n`
          : `Warning: server mode. Requests to ${hosted.join(', ')} reach the network.\n`,
      );
    }
  }
  if (networkMode === 'live') io.stderr('Warning: live mode. Hits reach real vendor accounts.\n');
}

/**
 * Checks `--server-container` before any browser starts. Returns `null` when the flag is off, the spec when it can run,
 * and undefined after writing the reason to stderr. Messages never hold the config, the path of the config or a seam value.
 */
export async function prepareServerContainer(
  args: Pick<RunArgs | SuiteArgs, 'serverContainer' | 'serverContainerConfig'>,
  serverHosts: readonly string[],
  io: Io,
  env: NodeJS.ProcessEnv = process.env,
): Promise<RunSpec['serverContainer'] | null | undefined> {
  if (!args.serverContainer) return null;
  const configSource: ConfigSource = args.serverContainerConfig !== undefined ? { kind: 'file', path: args.serverContainerConfig } : { kind: 'env' };
  try {
    const standIn = resolveStandInCommand(env, serverHosts);
    resolveUpstreamOrigin(env, serverHosts);
    if (standIn === undefined) {
      if (configSource.kind === 'env' && !env[CONFIG_ENV]) {
        io.stderr(`--server-container needs the container config: give --server-container-config <file> or set ${CONFIG_ENV}.\n`);
        return undefined;
      }
      loadContainerConfig(configSource, env);
    }
    const image = defaultServerContainerImage(readVersion(), env);
    if (standIn === undefined) await checkServerContainerHost({ image, env });
    return { configSource, image };
  } catch (error) {
    if (error instanceof ServerContainerError || error instanceof ServerContainerUsageError) {
      io.stderr(`${error.message}\n`);
      return undefined;
    }
    throw error;
  }
}

export function warnTestLoopbackHosted(io: Io): void {
  if (loopbackIsHostedForTests()) {
    io.stderr(`Warning: ${TEST_LOOPBACK_IS_HOSTED_ENV} is set. The fill, select and evaluate guards treat loopback hosts as hosted. This is for tests only.\n`);
  }
}

export function warnTestGtmOrigin(io: Io): void {
  const origin = parseTestGtmOrigin(process.env[TEST_GTM_ORIGIN_ENV]);
  if (origin) io.stderr(`Warning: ${TEST_GTM_ORIGIN_ENV} is set. gtm.js is fetched from ${origin}. This is for tests only.\n`);
}

/** A store cell record keeps the origin only: a store site may carry a path or query with a token. */
function storeCellSite(site: string): string {
  return new URL(site).origin;
}

export async function labelRecord(path: string, spec: Pick<RunSpec, 'label' | 'store' | 'consentCell' | 'variant' | 'out' | 'site'> & { canaries?: Canary[] }): Promise<string> {
  const { label, store, consentCell, variant, out, site, canaries } = spec;
  if (label === undefined && store === undefined && !variant && !canaries) return path;
  const text = await readFile(path, 'utf8');
  const newline = text.indexOf('\n');
  const run = {
    ...(JSON.parse(text.slice(0, newline)) as Run),
    ...(label !== undefined && { label }),
    ...(store !== undefined && { store, site: storeCellSite(site) }),
    ...(consentCell !== undefined && { consentCell }),
    ...(canaries && { canaries }),
    ...(variant && { variant: variant.name }),
  };
  await writeFile(path, `${jsonText(run)}${text.slice(newline)}`);
  if (!variant) return path;
  const target = join(out, `${[variant.fileStem, consentCell, variant.name].filter(Boolean).join('.')}.jsonl`);
  await rename(path, target);
  return target;
}

function markerNotDetected(message: string): boolean {
  return /test mode not detected(?! \()/.test(message);
}

function declarationHint(spec: RunSpec, label: string | undefined): string | undefined {
  if (!spec.testPayment) return undefined;
  const payments = spec.parsed.steps.flatMap((s) => (s.kind === 'payment' ? [s] : []));
  const failed = label === undefined ? undefined : payments.find((s) => s.label === label);
  const providers = failed ? [failed.value.provider] : [...new Set(payments.map((s) => s.value.provider))];
  const host = spec.testPayment.host;
  const hints = providers.filter((provider) => acceptsDeclaration(host, provider)).map((provider) => `{ "host": "${host}", "testMode": "${provider}" }`);
  if (hints.length === 0) return undefined;
  return `Declare it in ${testPaymentHostsPath()} with ${hints.join(' or ')} if this store is in test mode.`;
}

function queryNames(start: string): string[] {
  const query = start.split('#')[0]!.split('?').slice(1).join('?');
  return query.split('&').map((pair) => {
    // URL parsers drop tab, newline and carriage return inside a name.
    const raw = pair.split('=')[0]!.replace(/[\t\n\r]/g, '');
    try {
      return decodeURIComponent(raw.replace(/\+/g, ' '));
    } catch {
      return raw;
    }
  });
}

function withCanaries(start: string, canaries: Canary[]): string {
  const hash = start.indexOf('#');
  const base = hash < 0 ? start : start.slice(0, hash);
  const tail = hash < 0 ? '' : start.slice(hash);
  const added = canaries.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join('&');
  return `${base}${base.includes('?') ? (/[?&]$/.test(base) ? '' : '&') : '?'}${added}${tail}`;
}

const nameCanaries = maskCanaries;

async function scrubStepErrors(path: string, canaries: Canary[]): Promise<void> {
  const lines = (await readFile(path, 'utf8')).split('\n');
  const kept = lines.map((line, i) => (i > 0 && line.startsWith('{"type":"step"') ? nameCanaries(line, canaries) : line));
  await writeFile(path, kept.join('\n'));
}

/** The variables that supply `text`, directly or nested, whose own value holds a {name} that no variable declares. */
function undeclaredInValues(text: string, vars: Record<string, string>): [string, string][] {
  const found: [string, string][] = [];
  const seen = new Set<string>();
  const walk = (value: string): void => {
    for (const [, name] of value.matchAll(/\{(\w+)\}/g)) {
      if (!Object.hasOwn(vars, name!) || seen.has(name!)) continue;
      seen.add(name!);
      const own = vars[name!]!;
      for (const [, inner] of own.matchAll(/\{(\w+)\}/g)) {
        if (!Object.hasOwn(vars, inner!) && !found.some(([v, n]) => v === name && n === inner)) found.push([name!, inner!]);
      }
      walk(own);
    }
  };
  walk(text);
  return found;
}

export async function executeRun(spec: RunSpec, rawIo: Io, beforeRecord?: () => void): Promise<RunOutcome> {
  const { gtmOverride, variant } = spec;
  let parsed = spec.parsed;
  let canaries: Canary[] | undefined;
  let seed = spec.seed;
  let io = rawIo;
  const scrubber = gtmOverride ? new Scrubber(gtmOverride.gtmAuth) : undefined;
  if (scrubber) {
    io = { stdout: (t) => rawIo.stdout(scrubber.text(t)), stderr: (t) => rawIo.stderr(scrubber.text(t)) };
  }
  const failed = (error: string, code: 1 | 2 = 2): RunOutcome => {
    if (canaries) error = nameCanaries(error, canaries);
    io.stderr(error);
    return { code, error: scrubber ? scrubber.text(error) : error };
  };

  let filledStart = parsed.start;
  const places: [string, string][] = [['start', parsed.start], ...parsed.steps.flatMap((s, i): [string, string][] => (s.kind === 'visit' ? [[`steps[${i}]`, s.value]] : []))];
  const undeclared: string[] = [];
  for (const [place, text] of places) {
    try {
      const filled = fillVars(text, parsed.vars);
      if (place === 'start') filledStart = filled;
      for (const [variable, name] of undeclaredInValues(text, parsed.vars)) undeclared.push(`${place}: variable ${variable} uses {${name}} but vars has no "${name}".\n`);
    } catch (error) {
      if (!(error instanceof VarCycleError)) throw error;
      return failed(`${place}: ${error.message}. Break the cycle.\n`);
    }
  }
  if (undeclared.length) return failed(undeclared.join(''));

  if (parsed.options.canaries) {
    const held = queryNames(filledStart);
    const taken = CANARY_NAMES.find((name) => held.includes(name));
    if (taken) return failed(`options.canaries: the start URL already holds the ${taken} parameter. Remove it from start, or turn canaries off.\n`);
    seed ??= parsed.options.seed ?? Math.floor(Math.random() * 2 ** 31);
    canaries = canaryValues(seed, spec.consentCell);
    parsed = { ...parsed, start: withCanaries(filledStart, canaries) };
  }

  let records: RunRecords;
  let path: string;
  beforeRecord?.();
  try {
    const result = await recordScenario({
      networkMode: spec.network,
      serverHosts: parsed.options.serverHosts,
      outDir: spec.out,
      site: spec.site,
      scenario: spec.scenarioName,
      parsed,
      firstPartyHosts: parsed.options.firstPartyHosts,
      platformHosts: parsed.options.platformHosts,
      unloadGapIgnore: parsed.options.unloadGapIgnore,
      dataLayerNames: parsed.options.dataLayerNames,
      graceWindowMs: parsed.options.graceWindow ?? DEFAULT_GRACE_MS,
      seed,
      ...(canaries && { canaries }),
      headed: spec.headed,
      viewport: spec.viewport ?? parsed.options.viewport,
      netLog: spec.netLog,
      autoconsent: spec.autoconsentRules.length ? { ruleFiles: spec.autoconsentRules } : undefined,
      gtmOverride,
      warn: (text) => io.stderr(`Warning: ${text}\n`),
      trackerList: spec.trackers,
      ...(spec.testPayment && { testPayment: spec.testPayment }),
      ...(spec.serverContainer && { serverContainer: spec.serverContainer }),
      userAgentOverride: process.env.TAGREEVE_TEST_USER_AGENT || undefined,
    });
    records = result.records;
    path = result.path;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const ranScenario = error instanceof StepError || error instanceof GtmOverrideFailure || error instanceof ServerContainerFailure;
    if (error instanceof BrowserMissingError) return { ...failed('Chromium is not installed. Run `tagreeve install-browser`.\n'), failure: failureOf(error) };
    const prefix = error instanceof GtmOverrideFailure ? 'GTM override: ' : error instanceof ServerContainerFailure ? 'Server container: ' : '';
    let text = `Run failed: ${prefix}${message}\n`;
    const declareHint = spec.testPayment && markerNotDetected(message) && declarationHint(spec, error instanceof StepError ? error.label : undefined);
    if (declareHint) text += `${declareHint}\n`;
    const code = error instanceof StepError && error.hitWaitTimeout ? 1 : 2;
    const failure = scrubber ? redactFailure(failureOf(error), scrubber) : failureOf(error);
    const written = ranScenario && error.run ? error.run.path : undefined;
    if (written) {
      try {
        const kept = await labelRecord(written, { ...spec, canaries });
        if (canaries) await scrubStepErrors(kept, canaries);
        text += `Record: ${kept}\n`;
        return { ...failed(text, code), path: kept, failure };
      } catch {
        // The run failed already; a record that cannot be renamed or scrubbed must not turn the result into a crash.
      }
    }
    return { ...failed(text, code), failure };
  }

  try {
    path = await labelRecord(path, { ...spec, canaries });
  } catch {
    // Only a fixed sentence: a file system message can quote a path.
    return { ...failed('Run failed: the record could not be finalized.\n'), path, failure: { reason: 'runFailed' } };
  }
  if (spec.label !== undefined) records.run.label = spec.label;
  if (spec.store !== undefined) {
    records.run.store = spec.store;
    records.run.site = storeCellSite(spec.site);
  }
  if (spec.consentCell !== undefined) records.run.consentCell = spec.consentCell;
  if (canaries) records.run.canaries = canaries;
  if (variant) records.run.variant = variant.name;
  const exceptions: ExceptionReport[] = [];
  let results: Result[] = evaluate(allRecords(records), parsed, { exceptionReport: exceptions });
  for (const e of exceptions) if (e.expired) io.stderr(`Warning: the ${e.check} exception for ${e.host}${e.path ?? ''} (${e.source}) expired on ${e.until} and is not applied.\n`);
  if (scrubber) results = scrubber.deep(results);
  await appendFile(path, results.map((r) => jsonLine(r)).join(''));
  const serverContainerWarning = idleContainerWarning(records, parsed.options.serverHosts ?? []);
  return { code: exitCodeFor(results), path, summary: buildSummary(records, results, path, exceptions), ...(serverContainerWarning && { serverContainerWarning }) };
}

export async function loadConfigOrReport(flag: string | undefined, io: Io): Promise<{ ok: true; loaded: LoadedConfig | undefined } | { ok: false }> {
  try {
    return { ok: true, loaded: await loadProjectConfig(flag) };
  } catch (error) {
    if (!(error instanceof ProjectConfigLoadError)) throw error;
    io.stderr(`${error.message}\n`);
    return { ok: false };
  }
}

export async function runCommand(args: RunArgs, io: Io): Promise<number> {
  if (args.allowTestPayment !== undefined && args.site === undefined) {
    io.stderr(`${ALLOW_TEST_PAYMENT_NEEDS_SITE}\n`);
    return 2;
  }
  if (args.identityOut !== undefined) {
    const problem = await checkIdentityOutPath(args.identityOut);
    if (problem) {
      io.stderr(`${problem}\n`);
      return 2;
    }
  }
  const config = await loadConfigOrReport(args.config, io);
  if (!config.ok) return 2;
  const loaded = config.loaded;
  const site = args.site ?? loaded?.config.site;
  if (site === undefined) throw new UsageError(siteMissingMessage(loaded), 'run');
  let text: string;
  try {
    text = await readFile(args.scenario, 'utf8');
  } catch (error) {
    io.stderr(`Cannot read ${args.scenario}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const defaults: DefaultUsed[] = [];
  const trackerListPath = await resolveTrackerList(args.trackerList, defaults);
  const autoconsentRules = await resolveAutoconsentRules(args.autoconsentRules, defaults);
  let trackers: TrackerEntry[] = [];
  if (trackerListPath !== undefined) {
    try {
      trackers = await readTrackerList(trackerListPath);
    } catch (error) {
      io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }
  let parsed;
  try {
    parsed = parseScenario(text, trackers.map((t) => t.vendor));
  } catch (error) {
    if (!(error instanceof ScenarioError)) throw error;
    io.stderr(`${args.scenario} is not a valid scenario:\n${error.issues.map((i) => `  ${i}`).join('\n')}\n`);
    return 2;
  }
  if (loaded) parsed.options = mergeOptions(loaded.config.options, parsed.options);
  for (const warning of parsed.warnings) io.stderr(`Warning: ${warning}\n`);
  const undeclared = Object.keys(args.vars).filter((name) => !Object.hasOwn(parsed.vars, name));
  if (undeclared.length) {
    io.stderr(`--var ${undeclared.join(', ')} not declared in the scenario's vars. --var only overrides declared variables.\n`);
    return 2;
  }
  parsed.vars = { ...parsed.vars, ...args.vars };

  const network = resolveNetwork(args, parsed, io, loaded?.path);
  if (!network) return 2;
  if (refuseSiteHostEntry(args, parsed.options.serverHosts ?? [], site, io)) return 2;
  const serverContainer = await prepareServerContainer(args, parsed.options.serverHosts ?? [], io);
  if (serverContainer === undefined) return 2;

  const gates = await checkTestPaymentGates(parsed, site, args.allowTestPayment);
  if (!gates.ok) {
    io.stderr(`${gates.error}\n`);
    return 2;
  }

  let baseline: BaselineFile | undefined;
  let baselinePath = args.baseline;
  if (args.baselineDefault) {
    baselinePath = `${DEFAULT_BASELINES}/${baselineFileName(basename(args.scenario))}`;
    defaults.push({ setting: 'baseline', path: baselinePath });
  }
  if (baselinePath !== undefined) {
    try {
      baseline = await readBaseline(baselinePath);
    } catch (error) {
      if (!(error instanceof BaselineError)) throw error;
      io.stderr(`${error.message}\n`);
      return 2;
    }
  }

  let gtmOverride: GtmOverrideInput | undefined;
  try {
    parseTestGtmOrigin(process.env[TEST_GTM_ORIGIN_ENV]);
    if (args.gtmOverride !== undefined) gtmOverride = await readGtmOverride(args.gtmOverride);
  } catch (error) {
    if (!(error instanceof GtmOverrideError)) throw error;
    io.stderr(`${error.message}\n`);
    return 2;
  }
  warnTestGtmOrigin(io);
  warnTestLoopbackHosted(io);
  const { folder: out, notice } = await resolveRunFolder({ out: args.out, now: new Date(), label: args.label, base: loaded?.config.out });
  if (notice) io.stderr(notice);
  await warnIfNotIgnored(out, io.stderr);

  const outcome = await executeRun(
    {
      parsed,
      scenarioName: basename(args.scenario),
      network,
      site,
      out,
      ...(args.label !== undefined && { label: args.label }),
      seed: args.seed,
      headed: args.headed,
      viewport: args.viewport,
      netLog: args.netLog,
      autoconsentRules,
      trackers,
      gtmOverride,
      ...(gates.testPayment && { testPayment: gates.testPayment }),
      ...(serverContainer && { serverContainer }),
    },
    io,
    () => warnNetwork(args, parsed, io),
  );
  if (outcome.serverContainerWarning) io.stderr(`Warning: ${outcome.serverContainerWarning}\n`);
  const printFailure = (failure: RunFailure, record: string | undefined) => {
    if (!args.json) return;
    const redact = gtmOverride ? new Scrubber(gtmOverride.gtmAuth) : undefined;
    const object = { error: redact ? redactFailure(failure, redact) : failure, ...(record && { record: redact ? redact.text(record) : record }) };
    io.stdout(`${JSON.stringify(object, null, 2)}\n`);
  };
  if (!outcome.summary && outcome.failure) printFailure(outcome.failure, outcome.path);
  if (args.identityOut !== undefined && outcome.path) {
    try {
      await writeIdentityOut(args.identityOut, buildIdentityOut(await readRun(outcome.path)));
      if (outcome.summary) outcome.summary.identityOut = args.identityOut;
    } catch (error) {
      // Only the error code: a message from the file system or the parser could quote a value.
      io.stderr(`Cannot write the identity file ${args.identityOut}: ${(error as NodeJS.ErrnoException).code ?? 'unknown error'}.\n`);
      if (outcome.summary) printFailure({ reason: 'runFailed' }, outcome.path);
      return 2;
    }
  }
  if (!outcome.summary) return outcome.code;
  const listed = [...(loaded?.defaultUsed ? [loaded.defaultUsed] : []), ...defaults];
  if (listed.length) outcome.summary.defaults = listed;
  let code: 0 | 1 = outcome.code === 1 ? 1 : 0;
  if (baseline && outcome.path) {
    applyBaseline(outcome.summary, compareBaseline(baseline, await readRun(outcome.path)));
    if (outcome.summary.baseline?.drift) code = 1;
  }
  const output = args.json ? `${JSON.stringify(outcome.summary, null, 2)}\n` : `${formatSummary(outcome.summary)}\n`;
  io.stdout(gtmOverride ? new Scrubber(gtmOverride.gtmAuth).text(output) : output);
  return code;
}
