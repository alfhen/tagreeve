import { FICTIONAL_PHONE_HINT, GTM_TAG_STATUSES } from '@tagreeve/core';
import type { ConsentValue, NetworkMode, RequestOutcome, Severity } from '@tagreeve/core';
import { OTHER_NAME, isValueSegment, trackerVendorKeys, vendorKeys } from '@tagreeve/decoders';
import { LineCounter, parseDocument } from 'yaml';
import { isHostPattern, isServerHostPattern, isSpecificServerHost } from './hosts.ts';
import { isEventLabel, MAX_PUSH_PATH, pathProblem, PUSH_FRAME_KINDS, PUSH_KINDS, PUSH_TYPES, type PushFrameKind, type PushKind } from './push-shape.ts';
import { VALUE_CLASSES } from './value-class.ts';
import { isPushKeyName, parsePushPath, type PushMutation } from './push-mutation.ts';
import { PAYMENT_PROVIDERS, canonicalCard, findPaymentProvider } from './payment-providers.ts';

const ABSENT = 'absent';

export type ConsentField = 'analytics' | 'ads' | 'adUserData' | 'adPersonalization';

export const consentFields: readonly ConsentField[] = ['analytics', 'ads', 'adUserData', 'adPersonalization'];

export type CountOp = '>=' | '>' | '<=' | '<' | '=';

export interface Count {
  op: CountOp;
  n: number;
}

export interface Filter {
  vendor?: string[];
  event?: string[];
  consent: Partial<Record<ConsentField, ConsentValue>>;
  /** `present`, `absent` or an exact value. */
  ids: Record<string, string>;
  page?: { equals: string } | { matches: string };
  transport?: string[];
  host?: string[];
  outcome?: RequestOutcome[];
  /** Without it a rule matches hits from both senders. */
  sentBy?: 'browser' | 'server';
  params: Record<string, string>;
}

export interface Rule {
  kind: 'must' | 'mustNot';
  /** The entry as written, for messages. */
  description: string;
  line: number;
  filter: Filter;
  count?: Count;
  before?: 'consent';
  /** The text inside `epoch(...)`. */
  inEpoch?: string;
  after?: string;
  /** A step label; the window starts at that step's start. */
  from?: string;
  hashesMatch?: boolean;
  body?: { has?: string[]; only?: string[]; ignore?: string[] };
  /** Cookie names or `*` globs. A cookie rule selects cookies, not hits. */
  cookie?: string[];
  /** A tag rule selects entries of tag reports, not hits. */
  tag?: TagSelector;
  /** A dataLayer rule selects pushes, not hits. */
  dataLayer?: PushSelector;
}

export interface PushSelector {
  /** An event label as the --json push shapes show it. */
  event: string;
  /** Masked key paths with the `body.has` globs. */
  has?: string[];
  /** Path to one of string, number, boolean, null, object or array, or a list of them that may include `absent`. */
  types?: Record<string, string | string[]>;
  /** Path to a value class or a list of them, and a list may include `absent`. Every string leaf found there must have a listed class. */
  classes?: Record<string, string[]>;
  kind?: PushKind;
  frame?: PushFrameKind;
}

export interface TagSelector {
  id?: string;
  /** A tag name or a `*` glob. */
  name?: string;
  container?: string;
  /** The dataLayer event name the report is for, or a `*` glob. */
  event?: string;
  /** Without it any status matches. */
  status?: string[];
  /** Without it both sides match. */
  side?: 'web' | 'server';
}

/** A selector string, a role and accessible name, or a list of selectors tried in order. */
export type Locator = string | { role: string; name?: string; exact?: boolean } | { any: string[] };

/** A URL pattern: a path glob matched against the path and query, or a regular expression matched against the whole URL. */
export type UrlMatcher = { glob: string } | { matches: string };

/** What a `handoff` `until` or a `wait` waits for. */
export type Condition = { url: UrlMatcher } | { locator: Locator };

/** The hit a `wait` waits for. Each key is a list, matched as the same key of a hit rule. */
export interface HitWait {
  vendor: string[];
  event?: string[];
  host?: string[];
}

/** The shortest `wait: { hit }` timeout. A shorter one cannot outlast the 100 ms poll. */
export const HIT_WAIT_MIN_MS = 100;

export type StepBody =
  | { kind: 'visit'; value: string }
  | { kind: 'click'; value: Locator }
  | { kind: 'fill'; value: Record<string, string>; optional?: string[] }
  | { kind: 'select'; value: Record<string, string> }
  | { kind: 'consent'; value: 'accept' | 'reject' | 'none' | 'withdraw' }
  | { kind: 'wait'; value: number | { selector: Locator } | { url: UrlMatcher; timeout?: number } | { hit: HitWait; timeout?: number } }
  | { kind: 'addToCart'; value: string }
  | { kind: 'evaluate'; value: string }
  | { kind: 'mutatePushes'; value: PushMutation }
  | { kind: 'checkpoint'; value: string }
  | { kind: 'handoff'; value: string; until?: Condition; settle?: number; timeout?: number }
  | { kind: 'payment'; value: { provider: string; card: string } };

/** `label` is the written label, or the default: the checkpoint's own name, else the kind and the step's index. */
export type Step = StepBody & { label: string; line: number };

export interface Viewport {
  width: number;
  height: number;
}

export const VIEWPORT_MIN = 200;
export const VIEWPORT_MAX = 4000;

function isViewportSide(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= VIEWPORT_MIN && n <= VIEWPORT_MAX;
}

/** Reads `<W>x<H>`. Returns undefined for anything else, including `mobile`. */
export function parseViewportText(text: string): Viewport | undefined {
  const match = /^(\d{1,5})x(\d{1,5})$/.exec(text);
  if (!match) return undefined;
  const viewport = { width: Number(match[1]), height: Number(match[2]) };
  return isViewportSide(viewport.width) && isViewportSide(viewport.height) ? viewport : undefined;
}

export const VIEWPORT_HINT = `a size such as 390x844, with each side from ${VIEWPORT_MIN} to ${VIEWPORT_MAX}`;

/** The only check an exception may name in 0.15.0. */
export const EXCEPTION_CHECKS = ['possibleRealData'] as const;
export const MAX_EXCEPTIONS = 50;
/** The furthest an `until` may lie from the run date. */
export const MAX_EXCEPTION_DAYS = 366;
const EXCEPTION_KEYS = ['check', 'host', 'path', 'reason', 'until'];
const MAX_EXCEPTION_TEXT = 200;
const DAY_MS = 86_400_000;

/** A finding of one check that the project has decided to accept, until a date. */
export interface ScenarioException {
  check: (typeof EXCEPTION_CHECKS)[number];
  /** A host or `*.domain` wildcard, matched against the request's own host. */
  host: string;
  /** A `*` glob on the request path. Absent means every path. */
  path?: string;
  reason: string;
  /** A calendar date, `YYYY-MM-DD`. The exception applies through that day, by UTC date. */
  until: string;
  /** Where the entry was written. Set by the parser, never read from the file. */
  source: 'scenario' | 'config';
}

/** The UTC calendar date of `at`, as `YYYY-MM-DD`. */
export function runDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Days from the UTC date `from` to the UTC date `to`, both `YYYY-MM-DD`. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function isCalendarDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** An exception applies through its `until` day. */
export function exceptionExpired(exception: Pick<ScenarioException, 'until'>, today: string): boolean {
  return exception.until < today;
}

export interface ScenarioOptions {
  network?: Exclude<NetworkMode, 'live'>;
  seed?: number;
  consentTimeout?: number;
  graceWindow?: number;
  /** Milliseconds an `optional` fill entry waits for its field. */
  optionalTimeout?: number;
  /** `true` allows every unknown destination. A list allows only those hosts or `*.domain` wildcards. */
  allowUnknownDestination?: boolean | string[];
  firstPartyHosts?: string[];
  /** Hosts or `*.domain` wildcards whose `identifierRoute` routes are counted as allowed and not judged. */
  identifierRouteAllow?: string[];
  /** Path globs on the `--site` origin whose same-origin fetch or XHR writes a read-only run lets through, such as `/cart/add.js`. Scenario only: the project config refuses it. */
  readOnlyAllow?: string[];
  /** Findings of one check that the project accepts for a host and path until a date. The config's list and the scenario's list are joined. */
  exceptions?: ScenarioException[];
  /** `false` makes requests to known platform hosts `unknownDestination` again. Default: true. */
  platformHosts?: boolean;
  /** Regular expression matched against request URLs: a matching request in an `addToCart` step counts as a cart change. */
  cartRequest?: string;
  /** dataLayer event names or `*` globs that `unloadGap` never reports. */
  unloadGapIgnore?: string[];
  /** Up to 8 names of page globals to hook besides `dataLayer`, for a container loaded with a custom `l=` name. */
  dataLayerNames?: string[];
  /** Extra field names or `*` globs that `deniedIdentifiers` and `earlyIdentifiers` treat as analytics identifiers, matched against `Hit.fields`. */
  identifierFields?: string[];
  /** Hosts or `*.domain` wildcards that `server` mode passes through to the network. Every other collection request stays stubbed. */
  serverHosts?: string[];
  /** Browser viewport in CSS pixels. `--viewport` overrides it. */
  viewport?: Viewport;
  /** The selector `suite --consent` clicks to open the site's cookie settings in the `withdraw` cell. */
  withdrawWith?: string;
  /** Milliseconds the `withdraw` cell waits between the accept and the `withdrawWith` click, from 0 to 60s. Default: 1s. */
  withdrawWait?: number;
  /** Put six fake click IDs on the start URL. A start URL that already holds one is refused. */
  canaries?: boolean;
  /** The Consent Mode setup the scenario expects, judged by `consentModeOrder`. For scenarios only, not for the project config. */
  consentMode?: ConsentModeExpectation;
  /** Severity per built-in check. A check that is not listed is `fail`, except `earlyIdentifiers`, `consentModeSetup`, `consentModeOrder`, `consentStateMismatch`, `earlyIdentityPush`, `idHandover`, `doubleSend`, `clickIdHandover`, `serverContainerRejected`, `serverContainerSilent`, `serverContainerForward` and `tagScriptFailed`, which are `warn`. `identifierRoute` is `fail`, and `warn` turns every finding of it into a warning. */
  builtins?: Partial<Record<BuiltinName, Severity>>;
}

export const CONSENT_SIGNALS = ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization'] as const;
export type ConsentSignal = (typeof CONSENT_SIGNALS)[number];
export const CONSENT_MODES = ['basic', 'advanced'] as const;
export const MAX_CONSENT_REGIONS = 20;
const REGION_CODE = /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/;
const CONSENT_MODE_KEYS = ['mode', 'default', 'accept', 'region'];

/** `denied` and `granted` mean all four signals. */
export type ConsentModeDefault = 'denied' | 'granted' | Partial<Record<ConsentSignal, 'granted' | 'denied'>>;

export interface ConsentModeExpectation {
  mode?: (typeof CONSENT_MODES)[number];
  default?: ConsentModeDefault;
  /** The signals an accept grants. All four when absent. A reject grants nothing. */
  accept?: ConsentSignal[];
  /** Region codes, such as `DK` or `US-CA`, that the scenario expects a regional default for. */
  region?: string[];
}

export const BUILTIN_NAMES = ['unknownDestination', 'sandboxPageUrl', 'possibleRealData', 'deniedIdentifiers', 'earlyIdentifiers', 'consentModeSetup', 'consentModeOrder', 'consentStateMismatch', 'earlyIdentityPush', 'idHandover', 'doubleSend', 'clickIdHandover', 'serverContainerRejected', 'serverContainerSilent', 'serverContainerForward', 'tagScriptFailed', 'identifierRoute', 'readOnlyBlocked'] as const;
export type BuiltinName = (typeof BUILTIN_NAMES)[number];
export const SEVERITIES = ['fail', 'warn'] as const;

export const IDENTITY_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'address1', 'city', 'zip', 'country'] as const;
export type IdentityField = (typeof IDENTITY_FIELDS)[number];

export interface Scenario {
  start: string;
  vars: Record<string, string>;
  /** Fields of the run identity that the scenario sets instead of generating. */
  identity: Partial<Record<IdentityField, string>>;
  steps: Step[];
  expect: { must: Rule[]; mustNot: Rule[] };
  options: ScenarioOptions;
  /** Problems that do not stop the scenario from running. */
  warnings: string[];
}

export class ScenarioError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(issues.join('\n'));
    this.name = 'ScenarioError';
    this.issues = issues;
  }
}

const VENDOR_KEYS = new Set(['vendor', 'event', 'page', 'transport', 'host', 'outcome', 'count', 'before', 'in', 'after', 'from', 'sentBy']);
const GROUP_KEYS = ['consent', 'ids', 'params', 'identity', 'body'] as const;
const COOKIE_RULE_KEYS = ['cookie', 'before', 'in', 'after', 'from'];
const TAG_RULE_KEYS = ['tag', 'count', 'after', 'from'];
const PUSH_RULE_KEYS = ['dataLayer', 'count', 'before', 'in', 'after', 'from'];
const PUSH_SELECTOR_KEYS = ['event', 'has', 'types', 'classes', 'kind', 'frame'];
const MAX_PUSH_PATHS = 50;
const TAG_SELECTOR_KEYS = ['id', 'name', 'container', 'event', 'status', 'side'];
const MAX_TAG_TEXT = 200;
const BODY_KEYS = ['has', 'only', 'ignore'] as const;
const MAX_FIELD_NAME = 64;
const CONSENT_VALUES = ['granted', 'denied', 'unknown'];
const OUTCOMES = ['passed', 'stubbed', 'failed'];
const NETWORKS = ['stub', 'server'];
const CONSENT_ANSWERS = ['accept', 'reject', 'none', 'withdraw'];
const STEP_KINDS = ['visit', 'click', 'fill', 'select', 'consent', 'wait', 'addToCart', 'evaluate', 'mutatePushes', 'checkpoint', 'handoff', 'payment'];
const TOP_KEYS = ['start', 'vars', 'identity', 'steps', 'expect', 'options'];
const OPTION_KEYS = ['network', 'seed', 'consentTimeout', 'graceWindow', 'optionalTimeout', 'allowUnknownDestination', 'firstPartyHosts', 'identifierRouteAllow', 'platformHosts', 'cartRequest', 'unloadGapIgnore', 'dataLayerNames', 'builtins', 'identifierFields', 'serverHosts', 'viewport', 'withdrawWith', 'withdrawWait', 'canaries', 'consentMode', 'exceptions', 'readOnlyAllow'];
export const MAX_DATALAYER_NAMES = 8;
export const DATALAYER_NAME_PATTERN = /^[A-Za-z_$][\w$]{0,63}$/;
export const NEVER_TRAPPED_NAMES: readonly string[] = ['location', 'Shopify', '__proto__', 'constructor', 'prototype'];

export function isDataLayerName(name: unknown): name is string {
  return typeof name === 'string' && DATALAYER_NAME_PATTERN.test(name) && !NEVER_TRAPPED_NAMES.includes(name);
}

const HOST_HINT = ', each a host such as cdn.example.com or a wildcard such as *.example.com';

function isRegExp(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

function isHostList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(isHostPattern);
}

export type Path = (string | number)[];

export const MAX_READ_ONLY_ALLOW = 20;
const READ_ONLY_ALLOW_PATH = /^\/[A-Za-z0-9._~\-/*%]{0,198}$/;

/** A `readOnlyAllow` entry: a path that starts with `/` and may hold `*`. No host, no query. */
export function isReadOnlyAllowEntry(v: unknown): v is string {
  return typeof v === 'string' && READ_ONLY_ALLOW_PATH.test(v);
}

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parses "4s", "500ms", "2m" or a plain number of milliseconds. */
export function parseDuration(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/.exec(value.trim());
  if (!m) return undefined;
  const unit = m[2] ?? 'ms';
  return Number(m[1]) * (unit === 'm' ? 60_000 : unit === 's' ? 1000 : 1);
}

/** The one duration check. Every duration key fails with the same message. */
function durationAt(value: unknown, path: Path, fail: (path: Path, message: string) => void): number | undefined {
  const ms = parseDuration(value);
  if (ms === undefined) fail(path, 'must be a duration such as 4s, 500ms or 2m');
  return ms;
}

export function parseCount(value: unknown): Count | undefined {
  const text = String(value).trim();
  const m = /^(>=|<=|>|<|=)?\s*(\d+)$/.exec(text);
  if (!m || (typeof value !== 'string' && typeof value !== 'number')) return undefined;
  return { op: (m[1] as CountOp | undefined) ?? '=', n: Number(m[2]) };
}

export function countHolds(count: Count, actual: number): boolean {
  switch (count.op) {
    case '>=':
      return actual >= count.n;
    case '>':
      return actual > count.n;
    case '<=':
      return actual <= count.n;
    case '<':
      return actual < count.n;
    case '=':
      return actual === count.n;
  }
}

export function describeCount(count: Count): string {
  return count.op === '=' ? String(count.n) : `${count.op}${count.n}`;
}

export interface ParseOptionsSettings {
  /** The option names that are valid here. */
  keys?: readonly string[];
  /** `false` keeps every value out of the messages. */
  echo?: boolean;
  /** Recorded on each exception. The project config passes `config`. */
  source?: ScenarioException['source'];
  /** The date `until` is judged against. Default: now. */
  today?: Date;
}

function parseConsentMode(v: unknown, p: Path, fail: (path: Path, message: string) => void): ConsentModeExpectation | undefined {
  if (!isMap(v) || Object.keys(v).length === 0) {
    fail(p, `must be a mapping with at least one of ${CONSENT_MODE_KEYS.join(', ')}`);
    return undefined;
  }
  const expected: ConsentModeExpectation = {};
  const signalsHint = `${CONSENT_SIGNALS.join(', ')}`;
  for (const [key, value] of Object.entries(v)) {
    const kp = [...p, key];
    if (key === 'mode') {
      if (typeof value === 'string' && (CONSENT_MODES as readonly string[]).includes(value)) expected.mode = value as (typeof CONSENT_MODES)[number];
      else fail(kp, `must be ${CONSENT_MODES.join(' or ')}`);
    } else if (key === 'default') {
      if (value === 'denied' || value === 'granted') expected.default = value;
      else if (isMap(value) && Object.keys(value).length > 0 && Object.entries(value).every(([n, x]) => (CONSENT_SIGNALS as readonly string[]).includes(n) && (x === 'granted' || x === 'denied'))) {
        expected.default = value as Partial<Record<ConsentSignal, 'granted' | 'denied'>>;
      } else fail(kp, `must be denied, granted, or a mapping of ${signalsHint} to granted or denied`);
    } else if (key === 'accept') {
      if (Array.isArray(value) && value.length > 0 && value.every((x) => typeof x === 'string' && (CONSENT_SIGNALS as readonly string[]).includes(x))) {
        expected.accept = [...new Set(value as ConsentSignal[])];
      } else fail(kp, `must be a list of signals from ${signalsHint}`);
    } else if (key === 'region') {
      if (!Array.isArray(value) || value.length === 0 || value.length > MAX_CONSENT_REGIONS) fail(kp, `must be a list of 1 to ${MAX_CONSENT_REGIONS} region codes such as DK or US-CA`);
      else if (!value.every((x) => typeof x === 'string' && REGION_CODE.test(x))) fail(kp, 'each region must be a code such as DK or US-CA');
      else expected.region = [...new Set(value as string[])];
    } else fail(kp, `unknown key, expected one of ${CONSENT_MODE_KEYS.join(', ')}`);
  }
  return expected;
}

function parseExceptions(v: unknown, p: Path, fail: (path: Path, message: string) => void, source: ScenarioException['source'], today: string): ScenarioException[] | undefined {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_EXCEPTIONS) {
    fail(p, `must be a list of 1 to ${MAX_EXCEPTIONS} entries, each { check, host, path, reason, until }`);
    return undefined;
  }
  const out: ScenarioException[] = [];
  v.forEach((item, i) => {
    const ep = [...p, i];
    if (!isMap(item)) return fail(ep, 'must be a mapping with check, host, reason and until, and an optional path');
    let ok = true;
    const bad = (key: string, message: string) => {
      ok = false;
      fail([...ep, key], message);
    };
    for (const key of Object.keys(item)) if (!EXCEPTION_KEYS.includes(key)) bad(key, `unknown key, expected one of ${EXCEPTION_KEYS.join(', ')}`);
    const { check, host, path, reason, until } = item;
    if (!(EXCEPTION_CHECKS as readonly unknown[]).includes(check)) bad('check', `required, must be ${EXCEPTION_CHECKS.join(' or ')}`);
    if (!isHostPattern(host)) bad('host', `required, must be a host such as cdn.example.com or a wildcard such as *.example.com`);
    if (path !== undefined && !(typeof path === 'string' && /^\/[^\s\u0000-\u001f\u007f]*$/.test(path) && path.length <= MAX_EXCEPTION_TEXT)) bad('path', 'must be a path glob that starts with /, such as /collect/*');
    if (typeof reason !== 'string' || reason.trim() === '' || reason.length > MAX_EXCEPTION_TEXT || /[\u0000-\u001f\u007f]/.test(reason)) bad('reason', `required, must be one line of text of at most ${MAX_EXCEPTION_TEXT} characters`);
    if (until === undefined) bad('until', 'required, must be a date such as 2026-12-31');
    else if (!isCalendarDate(until)) bad('until', 'must be a calendar date such as 2026-12-31');
    else if (daysBetween(today, until) > MAX_EXCEPTION_DAYS) bad('until', `must be at most ${MAX_EXCEPTION_DAYS} days after the run date`);
    if (ok) out.push({ check: check as ScenarioException['check'], host: host as string, ...(path === undefined ? {} : { path: path as string }), reason: (reason as string).trim(), until: until as string, source });
  });
  return out;
}

/** The `options` mapping of a scenario or of the project config. A problem goes to `fail`; the result holds the valid entries. */
export function parseOptions(raw: unknown, path: Path, fail: (path: Path, message: string) => void, { keys = OPTION_KEYS, echo = true, source = 'scenario', today = new Date() }: ParseOptionsSettings = {}): ScenarioOptions {
  const options: ScenarioOptions = {};
  if (!isMap(raw)) fail(path, 'must be a mapping');
  else
    for (const [k, v] of Object.entries(raw)) {
      const p = [...path, k];
      if (!keys.includes(k)) fail(p, `unknown option, expected one of ${keys.join(', ')}`);
      else if (k === 'network') {
        if (v === 'live') fail(p, 'live is not allowed in a scenario. Pass --network live on the command line.');
        else if (typeof v === 'string' && NETWORKS.includes(v)) options.network = v as Exclude<NetworkMode, 'live'>;
        else fail(p, `must be one of ${NETWORKS.join(', ')}`);
      } else if (k === 'seed') {
        if (typeof v === 'number' && Number.isInteger(v)) options.seed = v;
        else fail(p, 'must be an integer');
      } else if (k === 'allowUnknownDestination') {
        if (typeof v === 'boolean' || isHostList(v)) options.allowUnknownDestination = v;
        else fail(p, `must be true, false or a list of hosts${HOST_HINT}`);
      } else if (k === 'platformHosts') {
        if (typeof v === 'boolean') options.platformHosts = v;
        else fail(p, 'must be true or false');
      } else if (k === 'cartRequest') {
        if (typeof v === 'string' && v !== '' && isRegExp(v)) options.cartRequest = v;
        else fail(p, 'must be a regular expression such as "/api/cart/add"');
      } else if (k === 'unloadGapIgnore') {
        if (Array.isArray(v) && v.every((x) => typeof x === 'string' && x !== '')) options.unloadGapIgnore = v as string[];
        else fail(p, 'must be a list of event names or globs such as consent_*');
      } else if (k === 'dataLayerNames') {
        const names: unknown[] = Array.isArray(v) ? v : [];
        if (!Array.isArray(v) || v.length === 0 || v.length > MAX_DATALAYER_NAMES) fail(p, `must be a list of 1 to ${MAX_DATALAYER_NAMES} global names such as myLayer`);
        else if (!names.every(isDataLayerName)) {
          fail(p, `each name must be a plain identifier of at most 64 characters (letters, digits, _ and $), and not ${NEVER_TRAPPED_NAMES.join(', ')}`);
        } else options.dataLayerNames = [...new Set(v as string[])];
      } else if (k === 'serverHosts') {
        if (!Array.isArray(v) || v.length === 0 || !v.every(isServerHostPattern)) fail(p, `must be a non-empty list of hosts${HOST_HINT}, each optionally followed by a path prefix such as sgtm.example.com/path`);
        else {
          const bad = v.find((host: string) => !isSpecificServerHost(host));
          if (bad !== undefined) fail(p, `${echo ? `"${bad}"` : 'a host in the list'} is a vendor host or a wildcard on a public suffix. List the server container's own host, such as sgtm.example.com or *.example.com`);
          else options.serverHosts = v as string[];
        }
      } else if (k === 'viewport') {
        if (isMap(v) && Object.keys(v).length === 2 && isViewportSide(v.width) && isViewportSide(v.height)) options.viewport = { width: v.width, height: v.height };
        else fail(p, `must be { width, height }, integers from ${VIEWPORT_MIN} to ${VIEWPORT_MAX}. The preset "mobile" does not exist`);
      } else if (k === 'withdrawWith') {
        if (typeof v === 'string' && v.trim() !== '') options.withdrawWith = v;
        else fail(p, 'must be a selector such as "#cookie-settings"');
      } else if (k === 'canaries') {
        if (typeof v === 'boolean') options.canaries = v;
        else fail(p, 'must be true or false');
      } else if (k === 'identifierFields') {
        if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === 'string' && x !== '')) fail(p, 'must be a non-empty list of field names or globs such as user_data.*');
        else if (v.some((x: string) => x.length > MAX_FIELD_NAME)) fail(p, `field names are at most ${MAX_FIELD_NAME} characters`);
        else options.identifierFields = v as string[];
      } else if (k === 'consentMode') {
        const expected = parseConsentMode(v, p, fail);
        if (expected) options.consentMode = expected;
      } else if (k === 'builtins') {
        if (!isMap(v)) fail(p, `must be a mapping of check name to ${SEVERITIES.join(' or ')}`);
        else {
          const builtins: NonNullable<ScenarioOptions['builtins']> = {};
          for (const [name, severity] of Object.entries(v)) {
            const bp = [...p, name];
            if (!(BUILTIN_NAMES as readonly string[]).includes(name)) fail(bp, `unknown builtin check, expected one of ${BUILTIN_NAMES.join(', ')}`);
            else if (typeof severity !== 'string' || !(SEVERITIES as readonly string[]).includes(severity))
              fail(bp, `must be ${SEVERITIES.join(' or ')}`);
            else builtins[name as BuiltinName] = severity as Severity;
          }
          options.builtins = builtins;
        }
      } else if (k === 'firstPartyHosts') {
        if (isHostList(v)) options.firstPartyHosts = v;
        else fail(p, `must be a list of hosts${HOST_HINT}`);
      } else if (k === 'identifierRouteAllow') {
        if (isHostList(v)) options.identifierRouteAllow = v;
        else fail(p, `must be a list of hosts${HOST_HINT}`);
      } else if (k === 'readOnlyAllow') {
        if (Array.isArray(v) && v.length >= 1 && v.length <= MAX_READ_ONLY_ALLOW && v.every(isReadOnlyAllowEntry)) options.readOnlyAllow = v;
        else fail(p, `must be a list of 1 to ${MAX_READ_ONLY_ALLOW} entries, each a path on the site's own origin such as /cart/add.js or /api/cart/*`);
      } else if (k === 'exceptions') {
        const list = parseExceptions(v, p, fail, source, runDate(today));
        if (list) options.exceptions = list;
      } else if (k === 'withdrawWait') {
        const ms = typeof v === 'string' && /^\d+(?:\.\d+)?(?:ms|s|m)$/.test(v.trim()) ? parseDuration(v) : undefined;
        if (ms === undefined || ms > 60000) fail(p, 'must be <n>ms, <n>s or <n>m, from 0s to 60s');
        else options.withdrawWait = ms;
      } else {
        const ms = durationAt(v, p, fail);
        if (ms === undefined) continue;
        if (k === 'consentTimeout') options.consentTimeout = ms;
        else if (k === 'optionalTimeout') {
          if (ms < 100 || ms > 30000) fail(p, 'must be from 100ms to 30s');
          else options.optionalTimeout = ms;
        } else options.graceWindow = ms;
      }
    }
  return options;
}

/** `extraVendorKeys` are vendor keys from a user tracker list, valid in `vendor:` besides the built-in ones. */
export function parseScenario(text: string, extraVendorKeys: readonly string[] = [], settings: { today?: Date } = {}): Scenario {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, uniqueKeys: true });
  const issues: string[] = [];

  const lineOf = (path: Path): number => {
    for (let n = path.length; n >= 0; n--) {
      const node = doc.getIn(path.slice(0, n), true) as { range?: number[] | null } | undefined;
      if (node?.range) return lines.linePos(node.range[0] ?? 0).line;
    }
    return 1;
  };
  const fail = (path: Path, message: string) => {
    const where = path.reduce<string>((acc, p) => (typeof p === 'number' ? `${acc}[${p}]` : acc ? `${acc}.${p}` : p), '');
    issues.push(`line ${lineOf(path)}: ${where ? `${where}: ` : ''}${message}`);
  };

  for (const e of doc.errors) issues.push(`line ${e.linePos?.[0].line ?? 1}: ${e.message.split('\n')[0]}`);
  if (issues.length) throw new ScenarioError(issues);

  const raw: unknown = doc.toJS();
  if (!isMap(raw)) throw new ScenarioError(['line 1: a scenario must be a YAML mapping']);

  for (const key of Object.keys(raw)) if (!TOP_KEYS.includes(key)) fail([key], `unknown key, expected one of ${TOP_KEYS.join(', ')}`);

  let start = '';
  if (typeof raw.start !== 'string' || !raw.start) fail(['start'], 'required, a path such as /products/{product}');
  else start = raw.start;

  const vars: Record<string, string> = {};
  if (raw.vars !== undefined) {
    if (!isMap(raw.vars)) fail(['vars'], 'must be a mapping of names to values');
    else
      for (const [k, v] of Object.entries(raw.vars)) {
        if (typeof v === 'string' || typeof v === 'number') vars[k] = String(v);
        else fail(['vars', k], 'must be a string or number');
      }
  }

  const warnings: string[] = [];
  const identity: Partial<Record<IdentityField, string>> = {};
  if (raw.identity !== undefined) {
    if (!isMap(raw.identity)) fail(['identity'], `must be a mapping of identity fields to values, from ${IDENTITY_FIELDS.join(', ')}`);
    else
      for (const [k, v] of Object.entries(raw.identity)) {
        if (!(IDENTITY_FIELDS as readonly string[]).includes(k)) fail(['identity', k], `unknown identity field, expected one of ${IDENTITY_FIELDS.join(', ')}`);
        else if (typeof v !== 'string' || !v.trim()) fail(['identity', k], 'must be a non-empty string');
        else {
          identity[k as IdentityField] = v;
        }
      }
    for (const [k, v] of Object.entries(identity)) {
      const problem = realDataWarning(v, identity.country);
      if (problem) warnings.push(`line ${lineOf(['identity', k])}: identity.${k}: ${problem}; do not write personal data in a scenario`);
    }
  }

  const checkVars = (value: string, path: Path) => {
    for (const m of value.matchAll(/\{(\w+)\}/g)) {
      if (!Object.hasOwn(vars, m[1]!)) fail(path, `uses {${m[1]}} but vars has no "${m[1]}"`);
    }
  };
  if (start) checkVars(start, ['start']);

  const steps: Step[] = [];
  const stepLabels = new Set<string>(['start']);
  if (raw.steps !== undefined) {
    if (!Array.isArray(raw.steps)) fail(['steps'], 'must be a list');
    else raw.steps.forEach((item, i) => parseStep(item, i));
  }

  function parseStep(item: unknown, i: number) {
    const path: Path = ['steps', i];
    const line = lineOf(path);
    const keys = isMap(item) ? Object.keys(item).filter((k) => k !== 'label') : [];
    if (!isMap(item) || keys.length !== 1) {
      fail(path, `a step is a mapping with exactly one key, one of ${STEP_KINDS.join(', ')}, and an optional label`);
      return;
    }
    const kind = keys[0]!;
    const value = item[kind];
    let label = `${kind}-${i + 1}`;
    if (item.label !== undefined) {
      if (typeof item.label === 'string' && /^[\w.-]+$/.test(item.label)) label = item.label;
      else fail([...path, 'label'], 'must be a string of letters, digits, dots, dashes and underscores');
    } else if (kind === 'checkpoint' && typeof value === 'string' && value) label = value;
    const add = (body: StepBody) => {
      if (stepLabels.has(label)) fail([...path, ...(item.label === undefined ? [kind] : ['label'])], `duplicate step label "${label}"`);
      stepLabels.add(label);
      steps.push({ ...body, label, line });
    };
    const str = (): string | undefined => {
      if (typeof value === 'string' && value) return value;
      fail([...path, kind], 'must be a non-empty string');
      return undefined;
    };
    const locator = (v: unknown = value, at: Path = [...path, kind]): Locator | undefined => {
      if (typeof v === 'string' && v) return v;
      if (!isMap(v)) {
        fail(at, 'must be a non-empty selector or a mapping with role and name, or any');
        return undefined;
      }
      const keys = Object.keys(v);
      if (keys.includes('any')) {
        const list = v.any;
        if (keys.length > 1) fail(at, 'any cannot be combined with other keys');
        else if (!Array.isArray(list) || list.length === 0 || !list.every((x) => typeof x === 'string' && x !== '')) {
          fail([...at, 'any'], 'must be a non-empty list of selectors');
        } else return { any: list as string[] };
        return undefined;
      }
      const unknown = keys.find((k) => !['role', 'name', 'exact'].includes(k));
      if (unknown !== undefined) fail([...at, unknown], 'unknown key, expected role, name, exact or any');
      else if (typeof v.role !== 'string' || !/^[a-z]+$/.test(v.role)) fail([...at, 'role'], 'must be a role name such as button or radio');
      else if (v.name !== undefined && (typeof v.name !== 'string' || v.name === '')) fail([...at, 'name'], 'must be a non-empty string');
      else if (v.exact !== undefined && typeof v.exact !== 'boolean') fail([...at, 'exact'], 'must be true or false');
      else if (v.exact !== undefined && v.name === undefined) fail([...at, 'exact'], 'needs a name');
      else {
        return {
          role: v.role,
          ...(v.name !== undefined ? { name: v.name as string } : {}),
          ...(v.exact !== undefined ? { exact: v.exact as boolean } : {}),
        };
      }
      return undefined;
    };
    const pushMutation = (v: unknown, at: Path): PushMutation | undefined => {
      // A key or path the scenario wrote can be a value, so a message shows it as (other) unless it reads like a name.
      const maskedFail = (where: Path, message: string) => {
        const shown = where.map((x) => (typeof x === 'string' && !/^[A-Za-z_$][\w$-]*$/.test(x) ? OTHER_NAME : typeof x === 'string' && isValueSegment(x) ? OTHER_NAME : x));
        const text = shown.reduce<string>((acc, x) => (typeof x === 'number' ? `${acc}[${x}]` : acc ? `${acc}.${x}` : x), '');
        issues.push(`line ${lineOf(where)}: ${text}: ${message}`);
      };
      if (!isMap(v)) {
        fail(at, 'must be a mapping with event, rename, drop or set');
        return undefined;
      }
      const before = issues.length;
      const out: PushMutation = {};
      const checkPath = (text: string, where: Path) => {
        const parsed = parsePushPath(text);
        if (typeof parsed === 'string') maskedFail(where, parsed);
      };
      for (const [key, raw] of Object.entries(v)) {
        const where = [...at, key];
        if (key === 'event') {
          if (typeof raw === 'string' && raw) out.event = raw;
          else fail(where, 'must be a non-empty event name');
        } else if (key === 'rename') {
          if (!isMap(raw) || Object.keys(raw).length === 0) fail(where, 'must be a mapping of path to the new key name');
          else {
            out.rename = {};
            for (const [from, to] of Object.entries(raw)) {
              checkPath(from, [...where, from]);
              if (typeof to === 'string' && isPushKeyName(to)) out.rename[from] = to;
              else maskedFail([...where, from], 'must be a key name of letters, digits, _, $ and -');
            }
          }
        } else if (key === 'drop') {
          if (!Array.isArray(raw) || raw.length === 0 || !raw.every((x) => typeof x === 'string')) fail(where, 'must be a list of paths');
          else {
            raw.forEach((x, n) => checkPath(x as string, [...where, n]));
            out.drop = raw as string[];
          }
        } else if (key === 'set') {
          if (!isMap(raw) || Object.keys(raw).length === 0) fail(where, 'must be a mapping of path to a string, number, true, false or null');
          else {
            out.set = {};
            for (const [to, value] of Object.entries(raw)) {
              checkPath(to, [...where, to]);
              // A YAML .inf or .nan is a number the page script would turn into null.
              if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) out.set[to] = value;
              else maskedFail([...where, to], 'must be a string, a finite number, true, false or null');
            }
          }
        } else maskedFail(where, 'unknown key, expected event, rename, drop or set');
      }
      if (issues.length > before) return undefined;
      if (out.rename === undefined && out.drop === undefined && out.set === undefined) {
        fail(at, 'needs at least one of rename, drop or set');
        return undefined;
      }
      return out;
    };
    const hitWait = (v: unknown, at: Path): HitWait | undefined => {
      if (!isMap(v)) {
        fail(at, 'must be a mapping with vendor, and optionally event and host');
        return undefined;
      }
      const before = issues.length;
      const out: Partial<HitWait> = {};
      for (const [key, raw] of Object.entries(v)) {
        if (key !== 'vendor' && key !== 'event' && key !== 'host') {
          fail([...at, key], 'unknown key, expected vendor, event or host');
          continue;
        }
        const items = Array.isArray(raw) ? raw : [raw];
        if (items.length === 0 || !items.every((x) => typeof x === 'string' && x)) fail([...at, key], 'must be a string or a list of strings');
        else if (key === 'vendor') {
          const known = [...vendorKeys, ...trackerVendorKeys, ...extraVendorKeys];
          const bad = (items as string[]).find((x) => !known.includes(x));
          if (bad !== undefined) fail([...at, key], `unknown vendor "${bad}"`);
          else out.vendor = items as string[];
        } else out[key] = items as string[];
      }
      if (issues.length === before && out.vendor === undefined) fail(at, 'needs vendor');
      return issues.length === before ? (out as HitWait) : undefined;
    };
    const urlMatcher = (v: unknown, at: Path): UrlMatcher | undefined => {
      if (typeof v === 'string' && v) return { glob: v };
      if (isMap(v) && Object.keys(v).length === 1 && 'matches' in v) {
        if (typeof v.matches !== 'string' || !v.matches) fail([...at, 'matches'], 'must be a non-empty regular expression');
        else
          try {
            new RegExp(v.matches);
            return { matches: v.matches };
          } catch {
            fail([...at, 'matches'], `"${v.matches}" is not a valid regular expression`);
          }
        return undefined;
      }
      fail(at, 'must be a path glob such as "/thank-you*" or a mapping with matches');
      return undefined;
    };
    const condition = (v: unknown, at: Path): Condition | undefined => {
      if (!isMap(v)) {
        fail(at, 'must be a mapping with url, or a locator (role and name, any, or selector)');
        return undefined;
      }
      if ('url' in v) {
        if (Object.keys(v).length > 1) fail(at, 'url cannot be combined with other keys');
        else {
          const url = urlMatcher(v.url, [...at, 'url']);
          if (url) return { url };
        }
        return undefined;
      }
      if ('selector' in v) {
        if (Object.keys(v).length > 1) fail(at, 'selector cannot be combined with other keys');
        else if (typeof v.selector !== 'string' || !v.selector) fail([...at, 'selector'], 'must be a non-empty selector');
        else return { locator: v.selector };
        return undefined;
      }
      const l = locator(v, at);
      return l === undefined ? undefined : { locator: l };
    };
    switch (kind) {
      case 'visit': {
        const v = str();
        if (v !== undefined) {
          checkVars(v, [...path, kind]);
          add({ kind, value: v });
        }
        return;
      }
      case 'click': {
        const v = locator();
        if (v !== undefined) add({ kind, value: v });
        return;
      }
      case 'addToCart':
      case 'evaluate':
      case 'checkpoint': {
        const v = str();
        if (v !== undefined) add({ kind, value: v });
        return;
      }
      case 'handoff': {
        if (!isMap(value)) {
          const v = str();
          if (v !== undefined) add({ kind, value: v });
          return;
        }
        const at = [...path, kind];
        const unknown = Object.keys(value).find((k) => !['text', 'until', 'settle', 'timeout'].includes(k));
        if (unknown !== undefined) {
          fail([...at, unknown], 'unknown key, expected text, until, settle or timeout');
          return;
        }
        const errors = issues.length;
        if (typeof value.text !== 'string' || !value.text) fail([...at, 'text'], 'must be a non-empty string');
        const until = value.until === undefined ? undefined : condition(value.until, [...at, 'until']);
        const duration = (key: 'settle' | 'timeout') => {
          if (value[key] === undefined) return undefined;
          return durationAt(value[key], [...at, key], fail);
        };
        const settle = duration('settle');
        const timeout = duration('timeout');
        if (value.settle !== undefined && value.until === undefined) fail([...at, 'settle'], 'needs until');
        if (issues.length > errors) return;
        add({
          kind,
          value: value.text as string,
          ...(until ? { until, settle: settle ?? 5000 } : {}),
          ...(timeout !== undefined ? { timeout } : {}),
        });
        return;
      }
      case 'payment': {
        const at = [...path, kind];
        if (!isMap(value)) {
          fail(at, 'must be a mapping with provider and card');
          return;
        }
        const unknown = Object.keys(value).find((k) => !['provider', 'card'].includes(k));
        if (unknown !== undefined) {
          fail([...at, unknown], 'unknown key, expected provider or card');
          return;
        }
        const provider = typeof value.provider === 'string' ? findPaymentProvider(value.provider) : undefined;
        if (!provider) {
          fail([...at, 'provider'], `must be one of ${PAYMENT_PROVIDERS.map((p) => p.id).join(', ')}`);
          return;
        }
        const card = typeof value.card === 'string' || typeof value.card === 'number' ? canonicalCard(provider, String(value.card)) : undefined;
        if (card === undefined) {
          fail([...at, 'card'], `is not a documented test value of ${provider.id}, see ${provider.docs}`);
          return;
        }
        add({ kind, value: { provider: provider.id, card } });
        return;
      }
      case 'mutatePushes': {
        const mutation = pushMutation(value, [...path, kind]);
        if (mutation) add({ kind, value: mutation });
        return;
      }
      case 'select': {
        if (!isMap(value) || Object.keys(value).length === 0) {
          fail([...path, kind], 'must be a mapping of selector to option value or label');
          return;
        }
        const fields: Record<string, string> = {};
        for (const [sel, v] of Object.entries(value)) {
          if (typeof v === 'string' && v) fields[sel] = v;
          else if (typeof v === 'number') fail([...path, kind, sel], `must be a string, so quote it ("${v}") to keep leading zeros`);
          else fail([...path, kind, sel], 'must be a non-empty string');
        }
        add({ kind, value: fields });
        return;
      }
      case 'fill': {
        if (!isMap(value) || Object.keys(value).length === 0) {
          fail([...path, kind], 'must be a mapping of selector to value');
          return;
        }
        const fields: Record<string, string> = {};
        const optional: string[] = [];
        for (const [sel, raw] of Object.entries(value)) {
          let v = raw;
          if (isMap(raw)) {
            const extra = Object.keys(raw).filter((key) => key !== 'value' && key !== 'optional');
            if (extra.length || typeof raw.value !== 'string' || !raw.value || raw.optional !== true) {
              fail([...path, kind, sel], 'must be a string, or { value: <string>, optional: true }');
              continue;
            }
            v = raw.value;
            optional.push(sel);
          }
          if (typeof v === 'string' && v) {
            fields[sel] = v;
            const problem = SECRET_FIELD.test(sel) ? undefined : realDataWarning(v, identity.country);
            if (problem) warnings.push(`line ${lineOf([...path, 'fill', sel])}: steps[${i}].fill.${sel}: ${problem}; fill uses the run identity, so do not write personal data in a scenario`);
          } else fail([...path, kind, sel], 'must be a non-empty string');
        }
        add(optional.length ? { kind, value: fields, optional } : { kind, value: fields });
        return;
      }
      case 'consent': {
        if (typeof value === 'string' && CONSENT_ANSWERS.includes(value)) add({ kind, value: value as never });
        else fail([...path, kind], `must be one of ${CONSENT_ANSWERS.join(', ')}`);
        return;
      }
      case 'wait': {
        const ms = parseDuration(value);
        if (ms !== undefined) add({ kind, value: ms });
        else if (typeof value === 'string' && /^\s*\d/.test(value)) fail([...path, kind], `"${value}" is not a duration such as 4s, 500ms or 2m`);
        else if (typeof value === 'string' && value.trim()) add({ kind, value: { selector: value } });
        else if (isMap(value) && 'hit' in value) {
          const unknown = Object.keys(value).find((k) => k !== 'hit' && k !== 'timeout');
          if (unknown !== undefined) fail([...path, kind, unknown], 'hit only takes timeout');
          else {
            const hit = hitWait(value.hit, [...path, kind, 'hit']);
            let timeout: number | undefined;
            if ('timeout' in value) {
              timeout = durationAt(value.timeout, [...path, kind, 'timeout'], fail);
              if (timeout !== undefined && timeout < HIT_WAIT_MIN_MS) {
                fail([...path, kind, 'timeout'], `must be at least ${HIT_WAIT_MIN_MS}ms`);
                timeout = undefined;
              }
            }
            if (hit && (!('timeout' in value) || timeout !== undefined)) add({ kind, value: timeout === undefined ? { hit } : { hit, timeout } });
          }
        } else if (isMap(value) && 'url' in value) {
          if (Object.keys(value).some((k) => k !== 'url' && k !== 'timeout')) fail([...path, kind], 'url only takes timeout');
          else {
            const url = urlMatcher(value.url, [...path, kind, 'url']);
            let timeout: number | undefined;
            if ('timeout' in value) {
              timeout = durationAt(value.timeout, [...path, kind, 'timeout'], fail);
            }
            if (url && (!('timeout' in value) || timeout !== undefined)) add({ kind, value: timeout === undefined ? { url } : { url, timeout } });
          }
        } else if (isMap(value)) {
          const v = locator();
          if (v !== undefined) add({ kind, value: { selector: v } });
        } else fail([...path, kind], 'must be a duration such as 4s, 500ms or 2m, a selector, or a locator mapping');
        return;
      }
      default:
        fail([...path, kind], `unknown step "${kind}", expected one of ${STEP_KINDS.join(', ')}`);
    }
  }

  const expectOut: Scenario['expect'] = { must: [], mustNot: [] };
  if (raw.expect !== undefined) {
    if (!isMap(raw.expect)) fail(['expect'], 'must be a mapping with must and mustNot lists');
    else {
      for (const key of Object.keys(raw.expect)) if (key !== 'must' && key !== 'mustNot') fail(['expect', key], 'unknown key, expected must or mustNot');
      for (const kind of ['must', 'mustNot'] as const) {
        const list = raw.expect[kind];
        if (list === undefined) continue;
        if (!Array.isArray(list)) fail(['expect', kind], 'must be a list');
        else
          list.forEach((entry, i) => {
            const rule = parseRule(kind, entry, ['expect', kind, i]);
            if (rule) expectOut[kind].push(rule);
          });
      }
    }
  }

  function parseTagSelector(v: unknown, path: Path): TagSelector | undefined {
    if (!isMap(v)) {
      fail(path, 'must be a mapping with id or name');
      return undefined;
    }
    const before = issues.length;
    const tag: TagSelector = {};
    const text = (key: string, raw: unknown, max: number): string | undefined => {
      const value = typeof raw === 'number' ? String(raw) : raw;
      if (typeof value !== 'string' || !value) fail([...path, key], 'must be a non-empty string');
      else if (value.length > max) fail([...path, key], `is at most ${max} characters`);
      else return value;
      return undefined;
    };
    for (const [key, raw] of Object.entries(v)) {
      const p = [...path, key];
      if (key === 'id') tag.id = text(key, raw, MAX_FIELD_NAME);
      else if (key === 'name') tag.name = text(key, raw, MAX_TAG_TEXT);
      else if (key === 'event') tag.event = text(key, raw, MAX_TAG_TEXT);
      else if (key === 'container') {
        if (typeof raw === 'string' && /^GTM-[A-Z0-9]+$/.test(raw)) tag.container = raw;
        else fail(p, 'must be a container ID such as GTM-XXXXXXX');
      } else if (key === 'status') {
        const items = Array.isArray(raw) ? raw : [raw];
        if (items.length === 0 || !items.every((x) => typeof x === 'string' && x && x.length <= MAX_FIELD_NAME)) fail(p, 'must be a status or a list of statuses');
        else if (!items.every((x) => GTM_TAG_STATUSES.includes(x as string))) fail(p, `must be one of ${GTM_TAG_STATUSES.join(', ')}`);
        else tag.status = items as string[];
      } else if (key === 'side') {
        if (raw === 'web' || raw === 'server') tag.side = raw;
        else fail(p, 'must be web or server');
      } else fail(p, `unknown key, expected one of ${TAG_SELECTOR_KEYS.join(', ')}`);
    }
    if ((tag.id === undefined) === (tag.name === undefined) && issues.length === before) fail(path, 'needs exactly one of id or name');
    return issues.length === before ? tag : undefined;
  }

  function parsePushSelector(v: unknown, path: Path): PushSelector | undefined {
    if (!isMap(v)) {
      fail(path, 'must be a mapping with event');
      return undefined;
    }
    const before = issues.length;
    let event: string | undefined;
    const selector: Partial<PushSelector> = {};
    const paths = (key: string, list: string[]): boolean => {
      const problem = list.map(pathProblem).find((x) => x !== undefined);
      if (problem !== undefined) fail([...path, key], problem);
      return problem === undefined;
    };
    for (const [key, raw] of Object.entries(v)) {
      const p = [...path, key];
      if (!PUSH_SELECTOR_KEYS.includes(key)) {
        const message = `unknown key, expected one of ${PUSH_SELECTOR_KEYS.join(', ')}`;
        if (pathProblem(key) === undefined) fail(p, message);
        else issues.push(`line ${lineOf(p)}: ${[...path, OTHER_NAME].reduce<string>((acc, x) => (typeof x === 'number' ? `${acc}[${x}]` : acc ? `${acc}.${x}` : x), '')}: ${message}`);
      }
      else if (key === 'event') {
        if (typeof raw === 'string' && raw !== '' && raw.length <= MAX_PUSH_PATH && isEventLabel(raw)) event = raw;
        else fail(p, 'must be an event name as the --json push shapes show it, such as purchase. A name that reads (other) there cannot be matched');
      } else if (key === 'has') {
        if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PUSH_PATHS || !raw.every((x) => typeof x === 'string' && x !== '')) {
          fail(p, `must be a list of 1 to ${MAX_PUSH_PATHS} key paths such as ecommerce.transaction_id`);
        } else if (paths(key, raw as string[])) selector.has = raw as string[];
      } else if (key === 'types') {
        const entries = isMap(raw) ? Object.entries(raw) : [];
        if (entries.length === 0 || entries.length > MAX_PUSH_PATHS) fail(p, `must be a mapping of 1 to ${MAX_PUSH_PATHS} key paths to a type, such as ecommerce.value: number`);
        else if (paths(key, entries.map(([k]) => k))) {
          const types: Record<string, string | string[]> = Object.create(null);
          const known = (x: unknown) => typeof x === 'string' && ([...PUSH_TYPES, ABSENT] as readonly string[]).includes(x);
          for (const [k, t] of entries) {
            if (typeof t === 'string' && (PUSH_TYPES as readonly string[]).includes(t)) types[k] = t;
            else if (Array.isArray(t) && t.length > 0 && t.every(known)) types[k] = t as string[];
            else fail([...p, k], `must be one of ${PUSH_TYPES.join(', ')}, or a list of them that may include ${ABSENT}`);
          }
          selector.types = types;
        }
      } else if (key === 'classes') {
        const entries = isMap(raw) ? Object.entries(raw) : [];
        if (entries.length === 0 || entries.length > MAX_PUSH_PATHS) fail(p, `must be a mapping of 1 to ${MAX_PUSH_PATHS} key paths to a value class or a list of them, and a list may include ${ABSENT}, such as ecommerce.currency: currency code`);
        else if (paths(key, entries.map(([k]) => k))) {
          const classes: Record<string, string[]> = Object.create(null);
          for (const [k, c] of entries) {
            const list = Array.isArray(c) ? c : [c];
            const allowed: readonly string[] = Array.isArray(c) ? [...VALUE_CLASSES, ABSENT] : VALUE_CLASSES;
            if (list.length > 0 && list.every((x) => typeof x === 'string' && allowed.includes(x))) classes[k] = list as string[];
            else fail([...p, k], `must be one value class or a non-empty list of them, from ${VALUE_CLASSES.join(', ')}`);
          }
          selector.classes = classes;
        }
      } else if (key === 'kind') {
        if (typeof raw === 'string' && (PUSH_KINDS as readonly string[]).includes(raw)) selector.kind = raw as PushKind;
        else fail(p, `must be one of ${PUSH_KINDS.join(', ')}`);
      } else if (typeof raw === 'string' && (PUSH_FRAME_KINDS as readonly string[]).includes(raw)) selector.frame = raw as PushFrameKind;
      else fail(p, `must be one of ${PUSH_FRAME_KINDS.join(', ')}`);
    }
    if (event === undefined && issues.length === before) fail(path, 'needs event');
    return issues.length === before && event !== undefined ? { ...selector, event } : undefined;
  }

  function parseRule(kind: Rule['kind'], entry: unknown, path: Path): Rule | undefined {
    if (!isMap(entry)) {
      fail(path, 'must be a mapping of filters and rule keys');
      return undefined;
    }
    const before = issues.length;
    const flat: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(entry)) {
      if ((GROUP_KEYS as readonly string[]).includes(k) && isMap(v)) {
        for (const [sub, sv] of Object.entries(v)) flat[`${k}.${sub}`] = sv;
      } else flat[k] = v;
    }
    const filter: Filter = { consent: {}, ids: {}, params: {} };
    const rule: Rule = { kind, description: JSON.stringify(entry), line: lineOf(path), filter };
    const list = (key: string, v: unknown, allowed?: string[]): string[] | undefined => {
      const items = Array.isArray(v) ? v : [v];
      if (items.length === 0 || !items.every((x) => typeof x === 'string' && x)) {
        fail([...path, key], 'must be a string or a list of strings');
        return undefined;
      }
      const out = items as string[];
      const bad = allowed ? out.find((x) => !allowed.includes(x)) : undefined;
      if (bad !== undefined) {
        fail([...path, key], `"${bad}" is not valid, expected one of ${allowed!.join(', ')}`);
        return undefined;
      }
      return out;
    };

    for (const [k, v] of Object.entries(flat)) {
      const p = [...path, k];
      if (k.startsWith('consent.')) {
        const field = k.slice(8) as ConsentField;
        if (!consentFields.includes(field)) fail(p, `unknown consent field, expected one of ${consentFields.join(', ')}`);
        else if (typeof v === 'string' && CONSENT_VALUES.includes(v)) filter.consent[field] = v as ConsentValue;
        else fail(p, `must be one of ${CONSENT_VALUES.join(', ')}`);
      } else if (k.startsWith('ids.')) {
        const name = k.slice(4);
        if (/^hashes(?:\.|$)/.test(name) && !/^hashes(?:\.[^.]+(?:\.matchesIdentity)?)?$/.test(name)) {
          fail(p, 'is not valid, expected ids.hashes, ids.hashes.<param> or ids.hashes.<param>.matchesIdentity');
        } else if (v === true) filter.ids[k.slice(4)] = 'present';
        else if (v === false) filter.ids[k.slice(4)] = 'absent';
        else if (typeof v === 'string' || typeof v === 'number') filter.ids[k.slice(4)] = String(v);
        else fail(p, 'must be present, absent or a value');
      } else if (k.startsWith('params.')) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') filter.params[k.slice(7)] = String(v);
        else fail(p, 'must be a string or number');
      } else if (k === 'identity.hashesMatch') {
        if (v !== true) fail(p, 'must be true');
        else if (kind === 'mustNot') fail(p, 'is only valid under must');
        else rule.hashesMatch = true;
      } else if (k.startsWith('body.')) {
        const key = k.slice(5);
        if (!(BODY_KEYS as readonly string[]).includes(key)) fail(p, `unknown key, expected one of ${BODY_KEYS.map((b) => `body.${b}`).join(', ')}`);
        else if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === 'string' && x !== '')) fail(p, 'must be a non-empty list of field names');
        else if (v.some((x: string) => x.length > MAX_FIELD_NAME)) fail(p, `field names are at most ${MAX_FIELD_NAME} characters`);
        else if (v.some((x: string) => x === '**.')) fail(p, '"**." needs a name after the dot');
        else (rule.body ??= {})[key as (typeof BODY_KEYS)[number]] = v as string[];
      } else if (k === 'cookie') {
        const l = list(k, v);
        if (l?.some((name) => name.length > MAX_FIELD_NAME)) fail(p, `cookie names are at most ${MAX_FIELD_NAME} characters`);
        else if (l) rule.cookie = l;
      } else if (k === 'tag') {
        const tag = parseTagSelector(v, p);
        if (tag) rule.tag = tag;
      } else if (k === 'dataLayer') {
        const selector = parsePushSelector(v, p);
        if (selector) rule.dataLayer = selector;
      } else if (k === 'vendor') {
        const l = list(k, v, [...vendorKeys, ...trackerVendorKeys, ...extraVendorKeys]);
        if (l) filter.vendor = l;
      } else if (k === 'event' || k === 'transport' || k === 'host') {
        const l = list(k, v);
        if (l) filter[k] = l;
      } else if (k === 'sentBy') {
        if (v === 'browser' || v === 'server') filter.sentBy = v;
        else fail(p, 'must be browser or server');
      } else if (k === 'outcome') {
        const l = list(k, v, OUTCOMES);
        if (l) filter.outcome = l as RequestOutcome[];
      } else if (k === 'page') {
        if (typeof v === 'string' && v) filter.page = { equals: v };
        else if (isMap(v) && Object.keys(v).length === 1 && typeof v.matches === 'string') {
          try {
            new RegExp(v.matches);
            filter.page = { matches: v.matches };
          } catch (e) {
            fail(p, `invalid regular expression: ${(e as Error).message}`);
          }
        } else fail(p, 'must be a string or { matches: <regex> }');
      } else if (k === 'count') {
        const c = parseCount(v);
        if (!c) fail(p, 'must be a number or a comparison such as ">=2", "0" or "<3"');
        else if (kind === 'mustNot') fail(p, 'is only valid under must; mustNot means none');
        else rule.count = c;
      } else if (k === 'before') {
        if (v === 'consent') rule.before = 'consent';
        else fail(p, 'must be "consent"');
      } else if (k === 'in') {
        const m = typeof v === 'string' ? /^epoch\(\s*([\w=]+)\s*\)$/.exec(v) : null;
        if (m && validEpochSelector(m[1]!)) rule.inEpoch = m[1]!;
        else fail(p, 'must be epoch(undecided), epoch(granted), epoch(denied), epoch(<field>=<value>) or epoch(label=<label>)');
      } else if (k === 'after') {
        if (typeof v !== 'string' || !v) fail(p, 'must be a step label');
        else if (!stepLabels.has(v)) fail(p, `"${v}" is not a step label, defined labels: ${[...stepLabels].join(', ') || 'none'}`);
        else rule.after = v;
      } else if (k === 'from') {
        if (typeof v !== 'string' || !v) fail(p, 'must be a step label');
        else if (!stepLabels.has(v)) fail(p, `"${v}" is not a step label, defined labels: ${[...stepLabels].join(', ') || 'none'}`);
        else rule.from = v;
      } else if (VENDOR_KEYS.has(k)) {
        fail(p, 'invalid');
      } else {
        fail(p, 'unknown key');
      }
    }
    if (rule.cookie) {
      const mixed = Object.keys(flat).filter((k) => !COOKIE_RULE_KEYS.includes(k));
      if (mixed.length) fail(path, `cookie cannot be combined with ${mixed.join(', ')}; it only takes before, in, after and from`);
    }
    if (rule.tag) {
      if (rule.before || rule.inEpoch) fail(path, 'consent scopes (before, in) on tag rules are not built; use after or from');
      const mixed = Object.keys(flat).filter((k) => !TAG_RULE_KEYS.includes(k) && k !== 'before' && k !== 'in');
      if (mixed.length) fail(path, `tag cannot be combined with ${mixed.join(', ')}; it only takes count, after and from`);
    }
    if (rule.dataLayer) {
      const mixed = Object.keys(flat).filter((k) => !PUSH_RULE_KEYS.includes(k));
      if (mixed.length) fail(path, `dataLayer cannot be combined with ${mixed.join(', ')}; it only takes count, before, in, after and from`);
      if (kind === 'mustNot' && rule.dataLayer.types) fail([...path, 'dataLayer', 'types'], 'is only valid under must');
      if (kind === 'mustNot' && rule.dataLayer.classes) fail([...path, 'dataLayer', 'classes'], 'is only valid under must');
    }
    if (rule.from && rule.after) fail(path, 'use either from or after, not both');
    if (rule.before && rule.inEpoch) fail(path, 'use either before or in, not both');
    if (rule.body?.has && rule.body.only) fail(path, 'body.has and body.only cannot be in the same entry');
    if (rule.body && rule.hashesMatch) fail(path, 'identity.hashesMatch cannot be combined with body.has or body.only');
    if (rule.body?.ignore && !rule.body.only) fail(path, 'body.ignore is only valid with body.only');
    return issues.length === before ? rule : undefined;
  }

  const options = raw.options === undefined ? {} : parseOptions(raw.options, ['options'], fail, settings.today ? { today: settings.today } : {});

  if (issues.length) throw new ScenarioError(issues);
  return { start, vars, identity, steps, expect: expectOut, options, warnings };
}

const EPOCH_LABELS = ['undecided', 'granted', 'denied', 'mixed', 'withdrawn'];

export function validEpochSelector(selector: string): boolean {
  if (['undecided', 'granted', 'denied'].includes(selector)) return true;
  const m = /^(\w+)=(\w+)$/.exec(selector);
  if (m?.[1] === 'label') return EPOCH_LABELS.includes(m[2]!);
  return !!m && consentFields.includes(m[1] as ConsentField) && CONSENT_VALUES.includes(m[2]!);
}

const RESERVED_EMAIL_DOMAIN = /(?:^|\.)(?:example\.(?:com|net|org)|[^.]+\.(?:test|invalid|example|localhost))$/i;

export const SECRET_FIELD = /card|cvc|cvv|iban|password|cc-/i;
const PHONE_SHAPE = /^(?:\+\d{8,15}|\+?[\d\s]*\(\d{3}\)\s?\d{3}[-.\s]\d{4}|\+?\d{0,3}[-.\s]?\d{3}[-.\s]\d{3}[-.\s]\d{4})$/;

// Digits only, country code first. Ranges set aside for fiction:
// US 555-0100 to 555-0199 (NANPA, https://www.nationalnanpa.com/),
// Sweden 070-174 06 05 to 06 99 (PTS, https://pts.se/),
// UK drama numbers (Ofcom, https://www.ofcom.org.uk/phones-and-broadband/phone-numbers/numbers-for-drama),
// Germany 030 23125 000 to 999 (Bundesnetzagentur, https://www.bundesnetzagentur.de/DE/Fachthemen/Telekommunikation/Nummerierung/DramaNumbers/artikel.html).
const FICTIONAL_PHONE = [
  /^1\d{3}55501\d\d$/,
  /^4670174(?:060[5-9]|06[1-9]\d)$/,
  /^447700900\d{3}$/,
  /^442079460\d{3}$/,
  /^441632960\d{3}$/,
  /^493023125\d{3}$/,
  /^4917139200\d{2}$/,
  /^49176040690\d{2}$/,
  /^44(?:113|114|115|116|117|118|121|131|141|151|161)4960\d{3}$/,
];

function looksLikeRealData(value: string): 'email' | 'phone' | undefined {
  const email = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/.exec(value.trim());
  if (email) return RESERVED_EMAIL_DOMAIN.test(email[1]!) ? undefined : 'email';
  const text = value.trim();
  if (!PHONE_SHAPE.test(text)) return undefined;
  const digits = text.replace(/\D/g, '');
  const international = digits.length > 10 || text.startsWith('+');
  const nationalUs = !international && /^\d{3}55501\d\d$/.test(digits);
  return nationalUs || FICTIONAL_PHONE.some((range) => range.test(digits)) ? undefined : 'phone';
}

const REAL_MOBILE_PREFIX: Record<string, RegExp> = { DE: /^49(?:15|16|17)/, GB: /^447/, SE: /^467/ };
const DIAL_CODE_COUNTRY: [string, string][] = [['49', 'DE'], ['46', 'SE'], ['44', 'GB'], ['1', 'US']];

function phoneWarning(value: string, declaredCountry: string | undefined): string {
  const digits = value.replace(/\D/g, '');
  const international = value.trim().startsWith('+');
  const fromDialCode = international ? DIAL_CODE_COUNTRY.find(([code]) => digits.startsWith(code))?.[1] : undefined;
  const country = fromDialCode ?? (international ? undefined : (declaredCountry?.toUpperCase() ?? 'US'));
  const reasons = ['it is not in a fictional range'];
  if (country && REAL_MOBILE_PREFIX[country]?.test(digits)) reasons.push('its mobile prefix is a real one');
  const hint = country && FICTIONAL_PHONE_HINT[country];
  const range = hint ? `use ${hint}` : 'no fictional range is known for it';
  return `looks like a real phone (${reasons.join(' and ')}${country ? ` for ${country}` : ''}); ${range}`;
}

function realDataWarning(value: string, country: string | undefined): string | undefined {
  const kind = looksLikeRealData(value);
  return kind === 'phone' ? phoneWarning(value, country) : kind && `looks like a real ${kind}`;
}
