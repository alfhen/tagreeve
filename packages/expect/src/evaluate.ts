import {
  fieldHashes,
  findStableHashes,
  hashEmail,
  hashPhone,
  isLibraryLoadPath,
  readings,
  scan,
  sha256,
  newId,
  type ConsentEpoch,
  type ConsentState,
  type ConsentValue,
  type Checkpoint,
  type Flag,
  type HashForms,
  type TagReport,
  type Hit,
  type DataLayerEvent,
  type Identity,
  type TagreeveRecord,
  type Run,
  type Request,
  type Response,
  type Result,
  type ResultNote,
  type Severity,
  type Step,
  binaryShare,
  globToRegExp,
  valueKinds,
  vendorName,
} from '@tagreeve/core';
import { GA4_BODY_ONLY_IGNORE, encodedQueryValues, type MultipartBody, OTHER_NAME, bodyEntries, guardFieldName, isValueSegment, multipartPartName, splitMultipart, META_BODY_ONLY_IGNORE, META_CAPI_BODY_ONLY_IGNORE, META_GATEWAY_BODY_ONLY_IGNORE, META_SGTM_BODY_ONLY_IGNORE, META_CAPI_PARAM_NAMES, metaCapiBaseParam, PINTEREST_CAPI_BODY_ONLY_IGNORE, SGTM_BODY_ONLY_IGNORE, isSandboxPageUrl, maskValuePath, matchesIgnoreList, identifierClass, identifierSignal, type IdentifierClass } from '@tagreeve/decoders';
import { consentModeSetup, GOOGLE_VENDORS } from './consent-mode-setup.ts';
import { consentModeOrder } from './consent-mode-order.ts';
import { consentStateMismatch } from './consent-state-mismatch.ts';
import { navigationTimes, type VisitStart } from './document.ts';
import { identifierRoute } from './identifier-route.ts';
import { earlyIdentityPush } from './early-identity-push.ts';
import { doubleSend } from './double-send.ts';
import { idHandover } from './id-handover.ts';
import { clickIdHandover } from './click-id-handover.ts';
import { tagScriptFailed } from './tag-script-failed.ts';
import { readOnlyBlocked } from './read-only-blocked.ts';
import { serverContainerForward, serverContainerRejected, serverContainerSilent, serverHostRequestCount, type ServerContainerForward, type ServerContainerRejected, type ServerContainerSilent } from './server-container-rejected.ts';
import { hostMatches, isFirstPartyHost } from './hosts.ts';
import { evaluatePushRule, fieldGlob } from './push-rules.ts';
import { evaluateTagRule, expectedTagsOf, type ExpectedTags } from './tags.ts';
import { consentFields, countHolds, type Count, describeCount, type ConsentField, type Filter, type Rule, type Scenario, type BuiltinName, type ScenarioException, exceptionExpired, runDate } from './scenario.ts';

export type EvalEpoch = ConsentEpoch;

export interface EvaluateOptions {
  identity?: Identity;
  /** Overrides the scenario option; default 50 ms. */
  graceWindowMs?: number;
  /** The run date for `exceptions`. Default: the day the recording started. */
  today?: Date;
  /** Receives one entry per option exception: its source, match count and whether it had expired. */
  exceptionReport?: ExceptionReport[];
}

export interface ExceptionReport {
  check: ScenarioException['check'];
  host: string;
  path?: string;
  reason: string;
  until: string;
  source: ScenarioException['source'];
  /** Findings it took out of the check. Always 0 when expired. */
  matches: number;
  expired: boolean;
}

export const DEFAULT_GRACE_MS = 50;

const MAX_LISTED = 5;
const MAX_NAMES = 12;

interface RealDataFinding {
  detail: string;
  /** Absent on a flag from a 0.11 record. */
  data?: { host?: string; places: readonly string[]; firstParty: boolean };
}

/** Groups findings by place and host. A finding with several places counts once in each. A finding without `data` is its own group. */
function groupRealData(findings: readonly RealDataFinding[]): Array<{ text: string; count: number; firstParty: boolean }> {
  const groups = new Map<string, { count: number; firstParty: boolean }>();
  for (const { detail, data } of findings) {
    if (!data) {
      groups.set(`\0${groups.size}:${detail}`, { count: 1, firstParty: false });
      continue;
    }
    for (const place of data.places) {
      const key = data.host ? `${place} at ${data.host}` : place;
      const g = groups.get(key) ?? { count: 0, firstParty: true };
      g.count += 1;
      g.firstParty &&= data.firstParty;
      groups.set(key, g);
    }
  }
  return [...groups]
    .map(([key, g]) => {
      const legacy = key.startsWith('\0');
      const marked = !legacy && g.firstParty;
      return { text: legacy ? key.slice(key.indexOf(':') + 1) : `${key} x${g.count}${marked ? ' (first party)' : ''}`, count: g.count, firstParty: marked };
    })
    .sort((a, b) => b.count - a.count || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
}

type Input = TagreeveRecord | EvalEpoch;

interface Context {
  hits: Hit[];
  requests: Map<string, Request>;
  index: JudgeIndex;
  /** Fixed before `asBrowserHits` rewrites requests, so `sentBy` keeps its meaning in a counterfactual. */
  serverHitIds: ReadonlySet<string>;
  epochs: EvalEpoch[];
  steps: Step[];
  responses: Response[];
  checkpoints: Checkpoint[];
  tagReports: TagReport[];
  dataLayerEvents: DataLayerEvent[];
  flags: Flag[];
  /** The visit steps with their start times. A main-frame document request is a navigation too. */
  visits: VisitStart[];
  expectedTags?: ExpectedTags;
  networkMode?: Run['networkMode'];
  grace: number;
  identity?: Identity;
  /** The host of the run record's site, and the scenario's `firstPartyHosts`. They decide which findings are first party. */
  siteHost?: string;
  firstPartyHosts: readonly string[];
  serverContainerRan?: boolean;
  serverContainerIdle?: boolean;
  rejectCell?: boolean;
  /** Hits that count as inside every epoch, time and consent selector of a rule. */
  anywhere?: ReadonlySet<string>;
  /** The run date, for `exceptions`. */
  today: Date;
  exceptionReport?: ExceptionReport[];
}

export function evaluate(records: readonly Input[], scenario: Scenario, options: EvaluateOptions = {}): Result[] {
  const runRecord = records.find((r): r is Run => r.type === 'run');
  const runId = runRecord?.id ?? records.find((r) => 'runId' in r)?.runId ?? newId('run');
  const allHits = records.filter((r): r is Hit => r.type === 'hit');
  const allRequests = new Map(records.filter((r): r is Request => r.type === 'request').map((r) => [r.id, r]));
  const index = judgeIndex(allHits, allRequests);
  const containerRan = Boolean(runRecord && (runRecord.serverContainer || runRecord.testServerContainer) && !runRecord.serverContainer?.error);
  const ctx: Context = {
    hits: allHits,
    requests: allRequests,
    index,
    serverHitIds: new Set(allHits.filter((h) => isServerHit(h, index)).map((h) => h.id)),
    epochs: records
      .filter((r): r is EvalEpoch => r.type === 'consentEpoch')
      .sort((a, b) => a.startT - b.startT),
    steps: records.filter((r): r is Step => r.type === 'step'),
    responses: records.filter((r): r is Response => r.type === 'response'),
    checkpoints: records.filter((r): r is Checkpoint => r.type === 'checkpoint'),
    tagReports: records.filter((r): r is TagReport => r.type === 'tagReport'),
    dataLayerEvents: records.filter((r): r is DataLayerEvent => r.type === 'dataLayerEvent'),
    flags: records.filter((r): r is Flag => r.type === 'flag'),
    visits: records
      .filter((r): r is Step => r.type === 'step')
      .filter((st) => scenario.steps.some((s) => s.kind === 'visit' && s.label === st.label))
      .map((st) => ({ stepId: st.id, t: st.startedAt })),
    expectedTags: expectedTagsOf(runRecord),
    networkMode: runRecord?.networkMode,
    grace: options.graceWindowMs ?? scenario.options.graceWindow ?? DEFAULT_GRACE_MS,
    identity: options.identity ?? identityOf(runRecord),
    siteHost: siteHostOf(runRecord),
    firstPartyHosts: scenario.options.firstPartyHosts ?? [],
    serverContainerRan: containerRan,
    serverContainerIdle: containerRan && serverHostRequestCount([...allRequests.values()], scenario.options.serverHosts ?? []) === 0,
    rejectCell: runRecord?.consentCell === 'reject',
    today: options.today ?? (runRecord?.startedAt ? new Date(runRecord.startedAt) : new Date()),
    exceptionReport: options.exceptionReport,
  };

  const results: Result[] = [];
  const add = (expectation: string, pass: boolean, evidence: string[], message: string, severity?: Severity, note?: ResultNote, timeJudged = false) => {
    const settled = settleServerSends(pass, evidence, severity, note, timeJudged, ctx);
    results.push({
      type: 'result',
      id: newId('result'),
      runId,
      expectation,
      pass,
      evidence,
      message,
      ...(settled.severity && { severity: settled.severity }),
      ...(settled.note && { note: settled.note }),
    });
  };

  const rejected = containerRan ? serverContainerRejected([...ctx.requests.values()], ctx.responses, scenario.options.serverHosts ?? []) : undefined;
  // A container that rejected the requests is not a container that served the wrong config, so the tag rule keeps its generic message.
  if (rejected && !rejected.pass) ctx.serverContainerRan = false;

  const silent = containerRan && rejected ? silentOf(records, ctx, scenario, rejected, runRecord) : undefined;
  // A record without answers gets no result.
  const answers = runRecord?.serverContainer?.passThroughAnswers;
  const forward = containerRan && answers ? serverContainerForward(answers, Object.keys(runRecord?.serverContainer?.diagnostics ?? {}).length > 0) : undefined;

  for (const kind of ['mustNot', 'must'] as const)
    for (const rule of scenario.expect[kind]) {
      const outcome = evaluateRule(rule, ctx);
      const { pass, evidence, message } = outcome;
      // A nested-name note is only a hint, so it must not hide that a placement of the probable hits would flip the verdict.
      const ownNote = outcome.note === 'nestedNameOnly' ? undefined : outcome.note;
      // A verdict that rests on no server hit being there says nothing when the container rejected the requests that would have made them.
      const absence = kind === 'must' ? !pass : pass;
      if (rejected &&!rejected.pass && absence && (kind === 'mustNot' || outcome.absent) && !ownNote && rule.filter.sentBy !== 'browser' && !rule.tag && !rule.dataLayer && !rule.cookie) {
        add(`${kind}: ${rule.description}`, false, evidence, REJECTED_MESSAGE, 'warn', 'serverContainerRejected');
        continue;
      }
      // Only a passed mustNot rests on no server hit: a must that found too few hits is real evidence of a missing one. Any note of the rule's own, a nested-name hint included, is kept.
      if (silent && !silent.pass && kind === 'mustNot' && pass && !outcome.note && rule.filter.sentBy !== 'browser' && !rule.tag && !rule.dataLayer && !rule.cookie) {
        add(`${kind}: ${rule.description}`, false, evidence, SILENT_MESSAGE, 'warn', 'serverContainerSilent');
        continue;
      }
      // The rejected and silent notes come first. Only a Google destination can be the one that did not load.
      if (forward && !forward.pass && kind === 'mustNot' && pass && !outcome.note && rule.filter.sentBy !== 'browser' && !rule.tag && !rule.dataLayer && !rule.cookie && (!rule.filter.vendor?.length || rule.filter.vendor.some((v) => v === 'ga4' || v === 'google-ads'))) {
        add(`${kind}: ${rule.description}`, false, evidence, FORWARD_MESSAGE, 'warn', 'serverContainerForward');
        continue;
      }
      const passes = (c: Context) => evaluateRuleHits(rule, c).pass;
      const scoped = !rule.tag && !rule.dataLayer && isScoped(rule);
      const failureRests = scoped && !pass && failureRestsOnProbableLink(ctx, passes, rule);
      const note = ownNote ?? (pass && scoped && passRestsOnProbableLink(ctx, passes, rule) ? 'serverSendProbableLink' : outcome.note);
      // A count rule's evidence can hold exact browser hits next to the probable ones, so the leak gate in settleServerSends must not turn it into a hard FAIL.
      const countRests = kind === 'must' && failureRests && !ownNote;
      add(`${kind}: ${rule.description}`, pass, evidence, message, countRests ? 'warn' : outcome.severity, countRests ? 'serverSendProbableLink' : note, scoped && (pass || failureRests));
    }

  builtInChecks(records, scenario, ctx, add, rejected, silent, forward);
  return results;
}

function silentOf(records: readonly Input[], ctx: Context, scenario: Scenario, rejected: ServerContainerRejected, runRecord: Run | undefined): ServerContainerSilent {
  const calls = [...ctx.requests.values()].filter((r) => r.captured === 'serverContainer');
  return serverContainerSilent({
    requests: [...ctx.requests.values()],
    responses: ctx.responses,
    serverHosts: scenario.options.serverHosts ?? [],
    rejected,
    decodedCalls: ctx.serverHitIds.size,
    containerCalls: calls.length,
    rejectCell: ctx.rejectCell === true,
    hasDiagnostics: Boolean(runRecord?.serverContainer?.diagnostics),
  });
}

const REJECTED_MESSAGE = 'cannot evaluate: the server container rejected most browser requests';
const SILENT_MESSAGE = 'cannot evaluate: the server container sent no vendor call';
const FORWARD_MESSAGE = 'cannot evaluate: a Google load of the server container failed';

type RuleOutcome = { pass: boolean; evidence: string[]; message: string; note?: ResultNote; severity?: Severity; /** A failed must that more matching hits could turn into a pass. */ absent?: boolean };

/** True when a count fails for too few hits, not too many. */
const countNeedsMore = (count: Count, actual: number): boolean => !countHolds(count, actual) && (count.op === '>=' || count.op === '>' || (count.op === '=' && actual < count.n));

const isScoped = (rule: Rule) => Boolean(rule.before || rule.inEpoch || rule.after || rule.from || consentFields.some((f) => rule.filter.consent[f]));

/** `after:` opens at the labelled step's end, `from:` at its start, so a visit's own page-load hits count only for `from:`. */
function ruleWindowStart(rule: Rule, ctx: Context): { at: number; text: string } | RuleOutcome | undefined {
  const label = rule.from ?? rule.after;
  if (!label) return undefined;
  const step = ctx.steps.find((s) => s.label === label);
  if (!step) {
    const known = ctx.steps.map((s) => s.label).join(', ') || 'none';
    return { pass: false, evidence: [], message: `Expected a step labelled "${label}", but the run has steps: ${known}.` };
  }
  return rule.from ? { at: step.startedAt, text: `from ${label}` } : { at: step.endedAt ?? step.startedAt, text: `after ${label}` };
}

/** Most hits whose placement is tried one by one for a rule: 2 ** MAX_SEARCHED_HITS placements. With more, a subset search (a rule with `body` or `hashesMatch`) warns without a search. A plain exact count is searched by number and never capped. */
const MAX_SEARCHED_HITS = 10;

/** A count of matching hits alone is decided by how many hits are placed. With an exact count, `body` or `hashesMatch`, which ones matter too. */
const dependsOnWhichHits = (rule: Rule) => rule.count?.op === '=' || Boolean(rule.body || rule.hashesMatch);

const isPlainExactCount = (rule: Rule) => rule.count?.op === '=' && !rule.body && !rule.hashesMatch;

/**
 * True when some placement of `unlinked` (placed anywhere or not) and `probable` (selected or left out) gives a pass other than `base`, or when there
 * are too many hits to try every placement. A probable hit counts when selected, by its link or by its own time, whichever puts it in scope, and only
 * those that either puts in scope are tried. A count alone is monotone in the hits selected, so the two extremes decide it. An exact count alone
 * depends only on how many unlinked hits are placed.
 */
function placementsChange(ctx: Context, rule: Rule, unlinked: readonly Hit[], probable: readonly Hit[], base: boolean): boolean {
  const byLink = scopedIds(rule, ctx);
  const byOwnTime = new Set(probable.filter((h) => scopedIds(rule, asBrowserHits(ctx, [h])).has(h.id)).map((h) => h.id));
  const reach = probable.filter((h) => byLink.has(h.id) || byOwnTime.has(h.id));
  if (unlinked.length + reach.length === 0) return false;
  const reachIds = new Set(reach.map((h) => h.id));
  const run = (placed: readonly Hit[], selected: readonly Hit[]) => {
    const chosen = new Set(selected.map((h) => h.id));
    const moved = asBrowserHits(ctx, selected.filter((h) => !byLink.has(h.id)));
    const placedCtx = { ...moved, hits: moved.hits.filter((h) => chosen.has(h.id) || !reachIds.has(h.id)), anywhere: new Set(placed.map((h) => h.id)) };
    return evaluateRuleHits(rule, placedCtx).pass !== base;
  };
  if (!dependsOnWhichHits(rule)) return run(unlinked, reach) || run([], []);
  const prefixes = isPlainExactCount(rule);
  // A plain exact count is searched by number with no cap, so the cap applies only to a subset search.
  if (!prefixes && unlinked.length + reach.length > MAX_SEARCHED_HITS) return true;
  if (prefixes) {
    // Every placed unlinked hit and every selected probable hit is in scope, so only their total counts: n + r + 1 runs.
    for (let k = 0; k <= unlinked.length + reach.length; k++) {
      const u = Math.min(k, unlinked.length);
      if (run(unlinked.slice(0, u), reach.slice(0, k - u))) return true;
    }
    return false;
  }
  for (let u = 0; u < 2 ** unlinked.length; u++) {
    const placed = unlinked.filter((_, i) => u & (2 ** i));
    for (let code = 0; code < 2 ** reach.length; code++) if (run(placed, reach.filter((_, i) => code & (2 ** i)))) return true;
  }
  return false;
}

function evaluateRule(rule: Rule, ctx: Context): RuleOutcome {
  const outcome = evaluateRuleHits(rule, ctx);
  if (rule.cookie || rule.tag || rule.dataLayer || !isScoped(rule)) return outcome;
  const unjudged = ctx.hits.filter((h) => isUnlinkedServerHit(h, ctx.index) && matchesFilter(h, { ...rule.filter, consent: {} }, ctx));
  if (unjudged.length === 0) return outcome;
  if (rule.kind === 'mustNot') {
    if (!outcome.pass) return outcome;
  } else {
    // A hard verdict needs every placement of the unlinked and probable hits to give it.
    let changes = placementsChange(ctx, rule, unjudged, [], outcome.pass);
    if (!changes) {
      const probable = probableHits(ctx, rule);
      // Probable hits alone are noted by the caller. Only a placement of both kinds together is settled here.
      changes = probable.length > 0 && !placementsChange(ctx, rule, [], probable, outcome.pass) && placementsChange(ctx, rule, unjudged, probable, outcome.pass);
    }
    if (!changes) return outcome;
  }
  return {
    pass: false,
    evidence: [...outcome.evidence, ...unjudged.map((h) => h.id)],
    message: `${outcome.message} Cannot evaluate: ${unjudged.length} server container hit${unjudged.length === 1 ? ' has' : 's have'} no link to a browser hit, so no consent state or time applies to ${unjudged.length === 1 ? 'it' : 'them'}.`,
    note: 'serverSendUnlinked',
  };
}

/** The context with the given server hits placed by their own time, as if the browser had sent them. */
function asBrowserHits(ctx: Context, hits: readonly Hit[]): Context {
  const requests = new Map(ctx.requests);
  for (const h of hits) {
    const request = requests.get(h.requestId);
    if (!request) continue;
    const own = { ...request };
    delete own.captured;
    requests.set(h.requestId, own);
  }
  return { ...ctx, requests, index: judgeIndex(ctx.hits, requests) };
}

/** The probable-linked hits, and for a rule that depends on which hits count, only those in its scope. */
function probableHits(ctx: Context, rule: Rule | undefined): Hit[] {
  const probable = ctx.hits.filter((h) => h.via?.confidence === 'probable' && viaHitOf(h, ctx.index) !== undefined);
  return rule ? probable.filter((h) => matchesFilter(h, { ...rule.filter, consent: {} }, ctx)) : probable;
}

/**
 * True when the verdict `passes` gives would change if the probable-linked server hits were placed by their own time. With a `rule`
 * every choice of selected or left out is tried, and a rule with `body` or `hashesMatch` rests when more than MAX_SEARCHED_HITS hits are in scope. A plain exact count has no cap.
 */
function passRestsOnProbableLink(ctx: Context, passes: (ctx: Context) => boolean, rule?: Rule): boolean {
  const probable = probableHits(ctx, rule);
  if (probable.length === 0) return false;
  if (!rule) return !passes(asBrowserHits(ctx, probable));
  return placementsChange(ctx, rule, [], probable, true);
}

/** True when the failing verdict `passes` gives would change if the probable-linked server hits were placed by their own time or left out. Searches as `passRestsOnProbableLink` does. */
function failureRestsOnProbableLink(ctx: Context, passes: (ctx: Context) => boolean, rule?: Rule): boolean {
  const probable = probableHits(ctx, rule);
  if (probable.length === 0) return false;
  const ids = new Set(probable.map((h) => h.id));
  const leftOut = () => passes({ ...ctx, hits: ctx.hits.filter((h) => !ids.has(h.id)) });
  if (!rule) return passes(asBrowserHits(ctx, probable)) || leftOut();
  return placementsChange(ctx, rule, [], probable, false);
}

function scopedHits(rule: Rule, ctx: Context): { hits: Hit[]; total: number; narrowed: string[] } | RuleOutcome {
  const anywhere = (h: Hit) => ctx.anywhere?.has(h.id) ?? false;
  let hits = ctx.hits.filter((h) => matchesFilter(h, anywhere(h) ? { ...rule.filter, consent: {} } : rule.filter, ctx));
  const total = hits.length;
  const narrowed: string[] = [];

  if (rule.before) {
    hits = hits.filter((h) => anywhere(h) || isBeforeConsent(h, ctx));
    narrowed.push('before consent');
  }
  if (rule.inEpoch) {
    const selector = rule.inEpoch;
    hits = hits.filter((h) => anywhere(h) || inEpoch(h, selector, ctx));
    narrowed.push(`in epoch(${selector})`);
  }
  const windowStart = ruleWindowStart(rule, ctx);
  if (windowStart && 'message' in windowStart) return windowStart;
  if (windowStart) {
    const { at: start, text } = windowStart;
    hits = hits.filter((h) => {
      if (anywhere(h)) return true;
      const at = judgedAt(h, ctx.index);
      return at !== undefined && at >= start;
    });
    narrowed.push(text);
  }

  return { hits, total, narrowed };
}

const scopedIds = (rule: Rule, ctx: Context): Set<string> => {
  const scope = scopedHits(rule, ctx);
  return new Set('hits' in scope ? scope.hits.map((h) => h.id) : []);
};

function evaluateRuleHits(rule: Rule, ctx: Context): RuleOutcome {
  if (rule.tag) {
    const window = ruleWindowStart(rule, ctx);
    if (window && 'message' in window) return window;
    return evaluateTagRule(rule, { reports: ctx.tagReports, expected: ctx.expectedTags, window, serverContainerRan: ctx.serverContainerRan, serverContainerIdle: ctx.serverContainerIdle, rejectCell: ctx.rejectCell });
  }
  if (rule.cookie) return evaluateCookieRule(rule, rule.cookie, ctx);
  if (rule.dataLayer) return evaluatePushRuleIn(rule, ctx);
  const scope = scopedHits(rule, ctx);
  if ('message' in scope) return scope;
  const { hits, total, narrowed } = scope;
  const where = narrowed.length ? ` ${narrowed.join(', ')}` : '';
  const vacuous = rule.before ? vacuousBeforeConsent(rule, ctx) : undefined;
  if (rule.body) return evaluateBodyRule(rule, rule.body, hits, where, total, vacuous);
  const ids = hits.map((h) => h.id);
  const found = `found ${hits.length} matching hit${hits.length === 1 ? '' : 's'}${narrowed.length ? ` (${total} before narrowing)` : ''}`;

  if (rule.kind === 'mustNot') {
    return {
      pass: hits.length === 0,
      evidence: ids,
      message: (hits.length === 0 ? `Expected no matching hits${where}, found none.` : `Expected no matching hits${where}, ${found}.`) + (vacuous ? ` ${vacuous}` : ''),
    };
  }

  const count = rule.count ?? { op: '>=' as const, n: 1 };
  const pass = countHolds(count, hits.length);
  const message = `Expected ${describeCount(count)} matching hits${where}, ${found}.${vacuous ? ` ${vacuous}` : ''}`;
  if (pass && rule.hashesMatch && hits.length > 0) {
    const check = checkHashes(hits, ctx);
    if (check.pass) return { pass: true, evidence: check.evidence, message: `${message} ${check.message}` };
    const matched = `${hits.length} hit${hits.length === 1 ? '' : 's'} matched ${describeSelector(rule.filter)}${where}`;
    const headline = check.headline ?? (countHolds(count, 0) ? UNMATCHED_HEADLINE : `Expected ${describeCount(count)} hits matching all conditions, found 0.`);
    return { pass: false, evidence: check.evidence, message: `${headline} ${matched}, but identity.hashesMatch failed: ${check.message}` };
  }
  return { pass, evidence: ids, message, ...(countNeedsMore(count, hits.length) && { absent: true }) };
}

const STUB_NO_COOKIES = 'stub mode: stubbed endpoints set no cookies';

interface CookieSighting {
  name: string;
  /** Request ID for a Set-Cookie header, checkpoint ID for a cookie jar. */
  evidence: string;
  /** Absent when the record has no time to place it by. */
  t: number | undefined;
  source: string;
  /** Host of the response, set on a Set-Cookie sighting. */
  host?: string;
}

function cookieSightings(matchers: RegExp[], ctx: Context): CookieSighting[] {
  const out: CookieSighting[] = [];
  const wanted = (name: string) => matchers.some((m) => m.test(name));
  for (const response of ctx.responses) {
    const request = ctx.requests.get(response.requestId);
    const t = request?.t;
    const host = request && hostOf(request.url);
    for (const name of response.setCookieNames) if (wanted(name)) out.push({ name, evidence: response.requestId, t, source: 'Set-Cookie', ...(host && { host }) });
  }
  for (const checkpoint of ctx.checkpoints)
    for (const cookie of checkpoint.cookies) if (wanted(cookie.name)) out.push({ name: cookie.name, evidence: checkpoint.id, t: checkpoint.t, source: `checkpoint "${checkpoint.label}"` });
  return out;
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/** RFC 6265 domain-match: a leading dot is ignored, and the host is the domain or a subdomain of it. */
function domainMatches(host: string, cookieDomain: string): boolean {
  const domain = cookieDomain.replace(/^\./, '').toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

type Stored = 'stored' | 'notStored' | 'alreadySet' | 'unknown';

/** A checkpoint this close after the request may have run while the response was still arriving. */
const STORAGE_MARGIN_MS = 50;

const STORED_RANK: Record<Stored, number> = { stored: 3, notStored: 2, alreadySet: 1, unknown: 0 };

/**
 * Reads the checkpoints around the request. The last one before it holding the cookie means it was already set. Otherwise, one
 * more than the margin after the request with the cookie means stored, and some without it means not stored.
 */
function storedState(sighting: CookieSighting, ctx: Context): Stored {
  if (sighting.t === undefined || !sighting.host) return 'unknown';
  const t = sighting.t;
  const host = sighting.host;
  const holds = (c: { cookies: { name: string; domain: string }[] }) => c.cookies.some((k) => k.name === sighting.name && domainMatches(host, k.domain));
  const before = ctx.checkpoints.filter((c) => c.t !== undefined && c.t < t).sort((a, b) => b.t! - a.t!)[0];
  if (before && holds(before)) return 'alreadySet';
  const later = ctx.checkpoints.filter((c) => c.t !== undefined && c.t > t + STORAGE_MARGIN_MS);
  if (later.length === 0) return 'unknown';
  return later.some(holds) ? 'stored' : 'notStored';
}

const STORED_TEXT = { stored: 'stored by the browser', notStored: 'no later checkpoint has it', alreadySet: 'the cookie was already set before this response' };

function storageText(sightings: CookieSighting[], ctx: Context): { text: string; notStored: boolean } | undefined {
  const byName = new Map<string, Stored>();
  for (const sighting of sightings.filter((x) => x.source === 'Set-Cookie')) {
    const state = storedState(sighting, ctx);
    const previous = byName.get(sighting.name);
    if (previous === undefined || STORED_RANK[state] > STORED_RANK[previous]) byName.set(sighting.name, state);
  }
  const named = (want: Stored) => [...byName].filter(([, state]) => state === want).map(([name]) => guardFieldName(name)).sort();
  const stored = named('stored');
  const notStored = named('notStored');
  const alreadySet = named('alreadySet');
  const groups = [
    { state: 'stored', names: stored, mixed: 'stored by the browser' },
    { state: 'notStored', names: notStored, mixed: 'no later checkpoint has' },
    { state: 'alreadySet', names: alreadySet, mixed: 'the cookie was already set before this response' },
  ] as const;
  const present = groups.filter((g) => g.names.length);
  if (!present.length) return undefined;
  const text = present.length === 1 ? STORED_TEXT[present[0]!.state] : present.map((g) => `${g.mixed}: ${listNames(g.names)}`).join('; ');
  return { text, notStored: notStored.length > 0 };
}

function beforeConsentAt(t: number, ctx: Context): boolean {
  const epoch = epochForHit(ctx.epochs, t, ctx.grace);
  return !epoch || (epoch === ctx.epochs[0] && epoch.label === 'undecided');
}

function inEpochAt(t: number, selector: string, ctx: Context): boolean {
  const epoch = epochForHit(ctx.epochs, t, ctx.grace);
  if (selector === 'undecided') return !epoch || epoch.label === 'undecided';
  if (!epoch) return false;
  if (selector.startsWith('label=')) return epoch.label === selector.slice('label='.length);
  if (selector === 'granted' || selector === 'denied') return (epoch.outcome ?? epoch.label) === selector;
  return stateMatches(epoch.state, selector);
}

/**
 * Reads cookie names only. A Set-Cookie header is placed at its request's time. A cookie in a checkpoint is
 * placed at the checkpoint's time, which says it was present then, not when it was set.
 */
function evaluateCookieRule(rule: Rule, patterns: string[], ctx: Context): RuleOutcome {
  let sightings = cookieSightings(patterns.map((p) => globToRegExp(p)), ctx);
  const total = sightings.length;
  const narrowed: string[] = [];
  const windowStart = ruleWindowStart(rule, ctx);
  if (windowStart && 'message' in windowStart) return windowStart;
  const timed = rule.before || rule.inEpoch || windowStart !== undefined;
  const unplaced = timed ? sightings.filter((s) => s.t === undefined) : [];
  if (timed) sightings = sightings.filter((s) => s.t !== undefined);
  const keep = (test: (t: number) => boolean) => {
    sightings = sightings.filter((s) => test(s.t!));
  };
  if (rule.before) {
    keep((t) => beforeConsentAt(t, ctx));
    narrowed.push('before consent');
  }
  if (rule.inEpoch) {
    const selector = rule.inEpoch;
    keep((t) => inEpochAt(t, selector, ctx));
    narrowed.push(`in epoch(${selector})`);
  }
  if (windowStart) {
    keep((t) => t >= windowStart.at);
    narrowed.push(windowStart.text);
  }

  const where = narrowed.length ? ` ${narrowed.join(', ')}` : '';
  const headerNames = new Set(sightings.filter((s) => s.source === 'Set-Cookie').map((s) => s.name));
  sightings = sightings.filter((s) => s.source === 'Set-Cookie' || !headerNames.has(s.name));
  const evidence = [...new Set(sightings.map((s) => s.evidence))];
  const wantedCount = rule.kind === 'must' ? { op: '>=' as const, n: 1 } : { op: '=' as const, n: 0 };
  const low = countHolds(wantedCount, sightings.length);
  if (low !== countHolds(wantedCount, sightings.length + unplaced.length)) {
    return {
      pass: false,
      evidence: unplaced.map((s) => s.evidence),
      message: `cannot evaluate: ${unplaced.length} matching cookie${unplaced.length === 1 ? '' : 's'} in a checkpoint with no time${where}.`,
    };
  }
  const names = [...new Set(sightings.map((s) => guardFieldName(s.name)))].sort();
  const sources = [...new Set(sightings.map((s) => s.source))];
  const headerOnly = sources.length === 1 && sources[0] === 'Set-Cookie';
  const requests = new Set(sightings.map((s) => s.evidence)).size;
  const storage = sightings.length ? storageText(sightings, ctx) : undefined;
  const count = headerOnly ? `${requests} request${requests === 1 ? '' : 's'}` : `${total} before narrowing`;
  const found = sightings.length
    ? `found ${listNames(names)} from ${sources.join(' and ')} (${count})${storage ? `; ${storage.text}` : ''}${sources.some((s) => s !== 'Set-Cookie') ? '. A checkpoint shows the cookie was present then, not when it was set' : ''}`
    : `found no matching cookie (${total} before narrowing)`;
  const expected = rule.kind === 'must' ? `Expected a matching cookie${where}` : `Expected no matching cookie${where}`;
  const stubbed = low && rule.kind === 'mustNot' && ctx.networkMode === 'stub';
  return {
    pass: low,
    evidence,
    message: `${expected}, ${found}.${stubbed ? ` ${STUB_NO_COOKIES}` : ''}`,
    ...(stubbed && { note: 'stubNoCookies' as const }),
    ...(storage?.notStored && { note: 'cookieNotStored' as const }),
  };
}

/** Pushes are placed by their own time, as cookies are. */
function evaluatePushRuleIn(rule: Rule, ctx: Context): RuleOutcome {
  const windowStart = ruleWindowStart(rule, ctx);
  if (windowStart && 'message' in windowStart) return windowStart;
  const narrowed: string[] = [];
  if (rule.before) narrowed.push('before consent');
  if (rule.inEpoch) narrowed.push(`in epoch(${rule.inEpoch})`);
  if (windowStart) narrowed.push(windowStart.text);
  const inScope = (t: number) =>
    (!rule.before || beforeConsentAt(t, ctx)) && (!rule.inEpoch || inEpochAt(t, rule.inEpoch, ctx)) && (!windowStart || t >= windowStart.at);
  const hookIncomplete = ctx.flags.some(
    (f) =>
      (f.kind === 'dataLayerIncomplete' || f.kind === 'dataLayerNotHooked') &&
      (f.recordIds.length === 0 || f.recordIds.some((id) => loaderReachesScope(ctx.requests.get(id), ctx, inScope, windowStart?.at))),
  );
  return evaluatePushRule(rule, { pushes: ctx.dataLayerEvents, inScope, where: narrowed.length ? ` ${narrowed.join(', ')}` : '', hookIncomplete });
}

/** An unhooked loader leaves its whole document unread: from the last navigation at or before it to the next one. A navigation is a document request of the loader's own frame that did not abort; without a frame on either side, any main-frame request counts. An embedded loader also ends with a main-frame navigation of its own page, since that unloads the frame. Both pages must be numbered, so a popup does not end it. */
function loaderReachesScope(loader: Request | undefined, ctx: Context, inScope: (t: number) => boolean, windowStartAt: number | undefined): boolean {
  if (!loader) return true;
  const navigations = navigationTimes({ requests: ctx.requests, visits: ctx.visits }, loader.frame);
  const start = Math.max(-Infinity, ...navigations.filter((t) => t <= loader.t));
  const end = Math.min(Infinity, ...navigations.filter((t) => t > loader.t));
  const candidates = [start, loader.t, windowStartAt, ...ctx.epochs.flatMap((e) => [e.startT, e.startT - ctx.grace])].filter(
    (t): t is number => t !== undefined && t >= start && t < end,
  );
  return candidates.some(inScope);
}

const NOT_RECORDED = 'cannot evaluate: field names not recorded';
const BODY_CUT = 'cannot evaluate: body not fully recorded';
const VENDOR_IGNORE: Record<string, readonly string[]> = { ga4: GA4_BODY_ONLY_IGNORE, meta: META_BODY_ONLY_IGNORE, 'meta-capi': META_CAPI_BODY_ONLY_IGNORE, 'meta-gateway': META_GATEWAY_BODY_ONLY_IGNORE, 'meta-sgtm': META_SGTM_BODY_ONLY_IGNORE, 'pinterest-capi': PINTEREST_CAPI_BODY_ONLY_IGNORE, sgtm: SGTM_BODY_ONLY_IGNORE };

function listNames(names: string[]): string {
  return names.length > MAX_NAMES ? `${names.slice(0, MAX_NAMES).join(', ')} and ${names.length - MAX_NAMES} more` : names.join(', ');
}

function cannotEvaluate(unreadable: Hit[], where: string): RuleOutcome {
  const notRecorded = unreadable.some((h) => !h.fields);
  return {
    pass: false,
    evidence: unreadable.map((h) => h.id),
    message: `${notRecorded ? NOT_RECORDED : BODY_CUT}: ${unreadable.length} selected hit${unreadable.length === 1 ? '' : 's'}${where}.`,
    note: notRecorded ? 'fieldsNotRecorded' : 'cannotEvaluateBody',
  };
}

function nestedNames(plain: string[], hits: Hit[]): string[] {
  const wanted = new Set(plain);
  const found = new Set<string>();
  for (const hit of hits)
    for (const field of hit.fields ?? []) if (field.includes('.') && wanted.has(field.slice(field.lastIndexOf('.') + 1))) found.add(guardFieldName(field));
  return [...found].sort();
}

function evaluateBodyRule(rule: Rule, body: NonNullable<Rule['body']>, selected: Hit[], where: string, total: number, vacuous?: string): RuleOutcome {
  const tail = vacuous ? ` ${vacuous}` : '';
  const narrowed = `${selected.length} selected hit${selected.length === 1 ? '' : 's'}${where}`;
  if (body.has) {
    const matchers = body.has.map(fieldGlob);
    const unreadable: Hit[] = [];
    const matching: { hit: Hit; names: string[] }[] = [];
    for (const hit of selected) {
      if (!hit.fields) {
        unreadable.push(hit);
        continue;
      }
      const names = hit.fields.filter((f) => matchers.some((m) => m.test(f)));
      if (names.length) matching.push({ hit, names });
      else if (hit.fieldsComplete === false) unreadable.push(hit);
    }
    const count = rule.kind === 'must' ? (rule.count ?? { op: '>=' as const, n: 1 }) : { op: '=' as const, n: 0 };
    const low = countHolds(count, matching.length);
    const undecided = Array.from({ length: unreadable.length }, (_, k) => countHolds(count, matching.length + k + 1)).some((holds) => holds !== low);
    if (undecided) return cannotEvaluate(unreadable, where);
    const names = [...new Set(matching.flatMap((m) => m.names))].sort();
    const evidence = matching.map((m) => m.hit.id);
    const found = matching.length
      ? `found ${matching.length} hit${matching.length === 1 ? '' : 's'} with body.has fields: ${listNames(names)}`
      : 'found no hit with the body.has fields';
    const expected = rule.kind === 'must' ? `Expected ${describeCount(count)} hits with body.has fields${where}` : `Expected no hit with body.has fields${where}`;
    const nested = matching.length ? [] : nestedNames(body.has.filter((n) => !n.includes('*')), selected);
    const nestedText = nested.length ? `; no top-level match; nested fields with this name: ${listNames(nested)}` : '';
    return { pass: low, evidence, ...(rule.kind === 'must' && countNeedsMore(count, matching.length) && { absent: true }), message: `${expected}, ${found} (${total} before narrowing)${nestedText}.${tail}`, ...(nested.length && { note: 'nestedNameOnly' as const }) };
  }

  const only = body.only!;
  const allowed = [...only, ...(body.ignore ?? [])].map(fieldGlob);
  if (rule.kind === 'must') {
    const count = rule.count ?? { op: '>=' as const, n: 1 };
    if (!countHolds(count, selected.length))
      return { pass: false, evidence: selected.map((h) => h.id), message: `Expected ${describeCount(count)} matching hits${where}, found ${selected.length}.${tail}`, ...(countNeedsMore(count, selected.length) && { absent: true }) };
  }
  const unreadable: Hit[] = [];
  const offenders: { hit: Hit; outside: string[] }[] = [];
  for (const hit of selected) {
    if (!hit.fields) {
      unreadable.push(hit);
      continue;
    }
    const vendorIgnore = VENDOR_IGNORE[hit.vendor] ?? [];
    const outside = hit.fields.filter((f) => !allowed.some((m) => m.test(f)) && !matchesIgnoreList(f, vendorIgnore));
    if (outside.length) offenders.push({ hit, outside });
    else if (hit.fieldsComplete === false) unreadable.push(hit);
  }
  if (offenders.length) {
    const lines = offenders.slice(0, MAX_LISTED).map((o) => `${o.hit.id} has fields outside body.only: ${listNames(o.outside)} (${o.outside.length} of ${o.hit.fields!.length})`);
    const more = offenders.length > MAX_LISTED ? ` and ${offenders.length - MAX_LISTED} more hits` : '';
    return { pass: false, evidence: offenders.map((o) => o.hit.id), message: `${lines.join('; ')}${more}.${tail}` };
  }
  if (unreadable.length) return cannotEvaluate(unreadable, where);
  return { pass: true, evidence: selected.map((h) => h.id), message: `All ${narrowed} have only fields allowed by body.only.${tail}` };
}

function describeSelector(filter: Filter): string {
  const parts = [
    filter.vendor && 'vendor',
    filter.event && 'event',
    filter.host && 'host',
    filter.transport && 'transport',
    filter.page && 'page',
    filter.outcome && 'outcome',
    filter.sentBy && 'sentBy',
    Object.keys(filter.ids).length > 0 && 'ids',
    Object.keys(filter.params).length > 0 && 'params',
    Object.keys(filter.consent).length > 0 && 'consent',
  ].filter((p): p is string => !!p);
  if (parts.length === 0) return 'the selector';
  if (parts.length === 1) return parts[0]!;
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`;
}

/**
 * Before consent, a non-Google hit takes the undecided epoch's state, so a granted or denied filter
 * cannot match it when that state does not say so.
 */
function vacuousBeforeConsent(rule: Rule, ctx: Context): string | undefined {
  const vendors = rule.filter.vendor;
  if (!vendors || vendors.some((v) => GOOGLE_VENDORS.has(v))) return undefined;
  const first = ctx.epochs[0];
  const state = first?.label === 'undecided' ? first.state : undefined;
  const blocked = consentFields.filter((f) => {
    const want = rule.filter.consent[f];
    return want !== undefined && (state?.[f] ?? 'unknown') !== want;
  });
  if (!blocked.length) return undefined;
  return `This rule cannot match: before consent, ${vendors.join(', ')} hits take the undecided state, where ${blocked.join(', ')} is not ${rule.filter.consent[blocked[0]!]}.`;
}

function matchesFilter(hit: Hit, f: Filter, ctx: Context): boolean {
  if (f.vendor && !f.vendor.includes(hit.vendor)) return false;
  if (f.event && (hit.event === null || !f.event.includes(hit.event))) return false;
  const effective = effectiveConsent(hit, ctx);
  for (const field of consentFields) {
    const want = f.consent[field];
    if (want && effective[field] !== want) return false;
  }
  for (const [name, want] of Object.entries(f.ids)) {
    const have = idValue(hit, name, ctx);
    const compared = name.endsWith('.matchesIdentity');
    const present = compared ? have === true : have !== undefined && have !== false;
    const absent = compared ? have === false : !present;
    if (want === 'present') {
      if (!present) return false;
    } else if (want === 'absent') {
      if (!absent) return false;
    } else if (String(have) !== want) return false;
  }
  if (f.page) {
    if (hit.page === null) return false;
    if ('equals' in f.page ? hit.page !== f.page.equals : !new RegExp(f.page.matches).test(hit.page)) return false;
  }
  if (f.sentBy && ctx.serverHitIds.has(hit.id) !== (f.sentBy === 'server')) return false;
  if (f.transport && !f.transport.includes(hit.transport)) return false;
  for (const [name, want] of Object.entries(f.params)) if (hit.params[name] !== want) return false;
  if (f.host || f.outcome) {
    const request = ctx.requests.get(hit.requestId);
    if (!request) return false;
    if (f.host && !hostForms(request.url).some((form) => f.host!.includes(form))) return false;
    if (f.outcome && !f.outcome.includes(request.outcome)) return false;
  }
  return true;
}

/** Reads `ids.<name>`, `ids.hashes` (any hash present), or `ids.hashes.<param>` and `ids.hashes.<param>.matchesIdentity` from the nested hashes. */
function idValue(hit: Hit, name: string, ctx: Context): boolean | null | undefined {
  if (name === 'hashes') return Object.values(hit.ids.hashes ?? {}).some((h) => h.present);
  if (Object.hasOwn(hit.ids, name)) {
    const flat = hit.ids[name];
    if (typeof flat !== 'object') return flat;
  }
  const [head, field, prop, ...rest] = name.split('.');
  if (head !== 'hashes' || !field || rest.length) return undefined;
  const hash = hit.ids.hashes && Object.hasOwn(hit.ids.hashes, field) ? hit.ids.hashes[field] : undefined;
  if (!hash) return undefined;
  if (prop === undefined) return hash.present;
  return prop === 'matchesIdentity' ? (hash.matchesIdentity ?? capiMatchesIdentity(hit, field, ctx.identity)) : undefined;
}

/** A `host:` rule matches the host with its port (`127.0.0.1:4173`) or the bare hostname (`127.0.0.1`). An IPv6 host may be written with or without brackets (`::1`, `[::1]`). */
function hostForms(url: string): string[] {
  try {
    const { host, hostname } = new URL(url);
    return [host, hostname, hostname.replace(/^\[|\]$/g, '')];
  } catch {
    return [''];
  }
}

type Placeable = Pick<ConsentEpoch, 'startT'> & Partial<Pick<ConsentEpoch, 'state' | 'label'>>;

function revokes(prev: Placeable, next: Placeable): boolean {
  if (next.label === 'withdrawn') return true;
  const before = prev.state;
  const after = next.state;
  return !!before && !!after && consentFields.some((f) => before[f] === 'granted' && after[f] === 'denied');
}

/**
 * The epoch a hit belongs to. A hit within the grace window before a boundary belongs to the new
 * epoch, since tags may fire on the consent update itself. That does not hold when the new epoch
 * denies a signal the previous one granted (a withdrawal, or a reject after a granted default): a hit
 * before it was sent while consent was still granted. A hit before the first epoch belongs to
 * none, unless that epoch is undecided, which is what the visitor was before it.
 */
export function epochForHit<E extends Placeable>(epochs: readonly E[], t: number, graceMs = DEFAULT_GRACE_MS): E | undefined {
  let found: E | undefined;
  epochs.forEach((e, i) => {
    const start = i === 0 ? (e.label === 'undecided' ? -Infinity : e.startT) : revokes(epochs[i - 1]!, e) ? e.startT : e.startT - graceMs;
    if (t >= start) found = e;
  });
  return found;
}

export interface JudgeIndex {
  hits: ReadonlyMap<string, Hit>;
  requests: ReadonlyMap<string, Request>;
}

export function judgeIndex(hits: readonly Hit[], requests: ReadonlyMap<string, Request> | readonly Request[]): JudgeIndex {
  return {
    hits: new Map(hits.map((h) => [h.id as string, h])),
    requests: requests instanceof Map ? requests : new Map((requests as readonly Request[]).map((r) => [r.id as string, r])),
  };
}

export function isServerHit(hit: Hit, index: JudgeIndex): boolean {
  return index.requests.get(hit.requestId)?.captured === 'serverContainer';
}

/** The browser hit a linked server hit takes its time and consent from. */
export function viaHitOf(hit: Hit, index: JudgeIndex): Hit | undefined {
  if (!hit.via || !isServerHit(hit, index)) return undefined;
  const via = index.hits.get(hit.via.hitId);
  return via && !isServerHit(via, index) ? via : undefined;
}

export function isUnlinkedServerHit(hit: Hit, index: JudgeIndex): boolean {
  return isServerHit(hit, index) && !viaHitOf(hit, index);
}

/**
 * The time a hit is placed by in consent epochs and time filters. A server container hit is placed
 * by the browser hit it came from, since its own time is when the container sent it on, which can
 * be after the visitor changed their answer. An unlinked server hit has none.
 */
export function judgedAt(hit: Hit, index: JudgeIndex): number | undefined {
  if (!isServerHit(hit, index)) return hit.t;
  return viaHitOf(hit, index)?.t;
}

function epochOf(hit: Hit, ctx: Context): EvalEpoch | undefined {
  const t = judgedAt(hit, ctx.index);
  return t === undefined ? undefined : epochForHit(ctx.epochs, t, ctx.grace);
}

function onlyProbableServerHits(evidence: readonly string[], ctx: Context): boolean {
  return (
    evidence.length > 0 &&
    evidence.every((id) => {
      const hit = ctx.index.hits.get(id);
      return hit?.via?.confidence === 'probable' && viaHitOf(hit, ctx.index) !== undefined;
    })
  );
}

/** Only an exact link can fail a run on time or consent. `timeJudged` marks results whose verdict depends on `judgedAt`; others keep their severity. */
function settleServerSends(
  pass: boolean,
  evidence: readonly string[],
  severity: Severity | undefined,
  note: ResultNote | undefined,
  timeJudged: boolean,
  ctx: Context,
): { severity: Severity | undefined; note: ResultNote | undefined } {
  if (!pass && note === 'serverSendUnlinked') return { severity: 'warn', note };
  if (note || !timeJudged) return { severity, note };
  const judged = evidence.filter((id) => {
    const hit = ctx.index.hits.get(id);
    return !hit || !isUnlinkedServerHit(hit, ctx.index);
  });
  if (!onlyProbableServerHits(judged, ctx)) return { severity, note };
  if (judged.length < evidence.length && !pass) return { severity: 'warn', note: 'serverSendUnlinked' };
  return { severity: pass ? severity : 'warn', note: 'serverSendProbableLink' };
}

/**
 * A Google hit that carries any consent states its own consent, and a field it does not carry stays
 * unknown. Every other hit takes the state of the epoch it falls in.
 */
function effectiveConsent(hit: Hit, ctx: Context): ConsentState {
  return effectiveConsentAt(hit, ctx.epochs, ctx.grace, ctx.index);
}

/** The consent state the evaluator uses for a hit. `epochs` must be sorted by `startT`. A server hit needs `index` and takes its via hit's state. */
export function effectiveConsentAt(hit: Hit, epochs: readonly EvalEpoch[], graceMs: number, index?: JudgeIndex): ConsentState {
  const t = index ? judgedAt(hit, index) : hit.t;
  if (t === undefined) return { analytics: 'unknown', ads: 'unknown', adUserData: 'unknown', adPersonalization: 'unknown' };
  // A linked server hit has the consent signals of its via hit, placed at the time `judgedAt` gives.
  const source = (index && viaHitOf(hit, index)) || hit;
  const base = epochForHit(epochs, t, graceMs)?.state;
  const own = GOOGLE_VENDORS.has(source.vendor) && consentFields.some((f) => source.consent[f] !== 'unknown');
  const pick = (f: ConsentField): ConsentValue => {
    if (own) return source.consent[f];
    return base ? base[f] : 'unknown';
  };
  return {
    analytics: pick('analytics'),
    ads: pick('ads'),
    adUserData: pick('adUserData'),
    adPersonalization: pick('adPersonalization'),
  };
}

function stateMatches(state: ConsentState, selector: string): boolean {
  if (selector === 'undecided') return false;
  if (selector === 'granted' || selector === 'denied') {
    const known = consentFields.map((f) => state[f]).filter((v) => v !== 'unknown');
    return known.length > 0 && known.every((v) => v === selector);
  }
  const [field, value] = selector.split('=') as [ConsentField, ConsentValue];
  return state[field] === value;
}

/** Timing decides this for every vendor: what a hit carries cannot show that the visitor had not yet answered. */
function inUndecidedEpoch(hit: Hit, ctx: Context): boolean {
  if (isUnlinkedServerHit(hit, ctx.index)) return false;
  const epoch = epochOf(hit, ctx);
  return !epoch || epoch.label === 'undecided';
}

function isBeforeConsent(hit: Hit, ctx: Context): boolean {
  if (isUnlinkedServerHit(hit, ctx.index)) return false;
  const epoch = epochOf(hit, ctx);
  return !epoch || (epoch === ctx.epochs[0] && epoch.label === 'undecided');
}

function inEpoch(hit: Hit, selector: string, ctx: Context): boolean {
  if (isUnlinkedServerHit(hit, ctx.index)) return false;
  if (selector === 'undecided') return inUndecidedEpoch(hit, ctx);
  if (selector.startsWith('label=')) return epochOf(hit, ctx)?.label === selector.slice('label='.length);
  if ((selector === 'granted' || selector === 'denied') && !GOOGLE_VENDORS.has(hit.vendor)) {
    const epoch = epochOf(hit, ctx);
    return (epoch?.outcome ?? epoch?.label) === selector;
  }
  return stateMatches(effectiveConsent(hit, ctx), selector);
}

const UNMATCHED_HEADLINE = 'Expected every hashed identity value to match the run identity.';
const EMAIL_PARAM = /^(?:em|ud\[em\]|hashedEmail|sha256_email_address|user_data\.email_address)$/;
const PHONE_PARAM = /^(?:ph|ud\[ph\]|hashedPhone|sha256_phone_number|user_data\.phone_number)$/;
const FIELD_PARAMS: Record<string, (identity: Identity) => string> = {
  'user_data.first_name': (i) => i.firstName,
  'user_data.last_name': (i) => i.lastName,
  'user_data.street': (i) => i.address1,
  'user_data.city': (i) => i.city,
  'user_data.postal_code': (i) => i.zip,
  'user_data.country': (i) => i.country,
};

const FIELD_LABELS: Record<string, string> = {
  'user_data.first_name': 'first name',
  'user_data.last_name': 'last name',
  'user_data.street': 'street',
  'user_data.city': 'city',
  'user_data.postal_code': 'postal code',
  'user_data.country': 'country',
};

function fieldLabel(name: string): string {
  return EMAIL_PARAM.test(name) ? 'email' : PHONE_PARAM.test(name) ? 'phone' : (FIELD_LABELS[name] ?? name);
}

function joinLabels(labels: Set<string>): string {
  const all = [...labels];
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : (all[0] ?? '');
}

const PLAIN_ADDRESS_PARAMS = new Set(['user_data.city', 'user_data.postal_code', 'user_data.country']);
// Only these vendors document plain city, postal code and country. The Conversions API requires them hashed.
const PLAIN_ADDRESS_VENDORS = new Set(['sgtm']);
export const HASH_REQUIRED_VENDORS: ReadonlySet<string> = new Set(['meta-capi']);
const DIGEST_SHAPE = /^(?:[0-9a-f]{64}|[A-Za-z0-9+/_-]{43}=?)$/i;

function allForms(h: HashForms): string[] {
  return [h.hex, h.base64, h.base64url];
}

type HashVerdict = 'plain' | 'plainRequired' | 'match' | 'unhashed' | 'wrong';

/** The field a param belongs to. The Conversions API indexes further values (`user_data.city.1`); every check uses the base. */
function identityParamName(vendor: string, name: string): string {
  return vendor === 'meta-capi' ? metaCapiBaseParam(name) : name;
}

/** Judges one hit param against the run identity. Undefined for a param that is not an identity field or is empty. */
function hashJudge(identity: Identity): (vendor: string, name: string, value: string) => HashVerdict | undefined {
  const emailHashes = new Set(allForms(hashEmail(identity.email)));
  const phone = hashPhone(identity.phone);
  const phoneHashes = new Set([...allForms(phone), ...allForms(sha256(identity.phone.replace(/\D/g, '')))]);
  const plain = new Set([identity.email.toLowerCase(), identity.phone.toLowerCase(), identity.phone.replace(/\D/g, '')]);
  // A literal fill value stands in for a field the checkout would not take as generated, such as a German city,
  // so it can match a name or address hash. An email or phone must still be the identity's own.
  const extra = identity.extra ?? [];
  return (vendor, rawName, value) => {
    const name = identityParamName(vendor, rawName);
    const field = FIELD_PARAMS[name]?.(identity);
    const accepted = field === undefined ? [] : [field, ...extra];
    const known = EMAIL_PARAM.test(name)
      ? emailHashes
      : PHONE_PARAM.test(name)
        ? phoneHashes
        : field !== undefined
          ? fieldHashes(...accepted)
          : undefined;
    if (!known || !value) return undefined;
    if (PLAIN_ADDRESS_PARAMS.has(name) && PLAIN_ADDRESS_VENDORS.has(vendor) && !DIGEST_SHAPE.test(value)) return 'plain';
    if (known.has(value)) return 'match';
    const typed = value.trim().toLowerCase();
    if (plain.has(typed) || accepted.some((v) => v.trim().toLowerCase() === typed)) return 'unhashed';
    return PLAIN_ADDRESS_PARAMS.has(name) && HASH_REQUIRED_VENDORS.has(vendor) && !DIGEST_SHAPE.test(value) ? 'plainRequired' : 'wrong';
  };
}

/** Whether every value of a Conversions API field matches the run identity. Null when none can be checked. */
function capiMatchesIdentity(hit: Hit, field: string, identity: Identity | undefined): boolean | null {
  const base = Object.hasOwn(META_CAPI_PARAM_NAMES, field) ? META_CAPI_PARAM_NAMES[field] : undefined;
  if (hit.vendor !== 'meta-capi' || !identity || !base) return null;
  const judge = hashJudge(identity);
  const verdicts = Object.entries(hit.params)
    .filter(([name]) => metaCapiBaseParam(name) === base)
    .map(([name, value]) => judge(hit.vendor, name, value))
    .filter((v) => v !== undefined);
  return verdicts.length === 0 ? null : verdicts.every((v) => v === 'match');
}

function checkHashes(hits: Hit[], ctx: Context): { pass: boolean; evidence: string[]; message: string; headline?: string } {
  const identity = ctx.identity;
  if (!identity) {
    return {
      pass: false,
      evidence: hits.map((h) => h.id),
      headline: 'Expected every hashed identity value to match the run identity, but it could not be checked.',
      message: 'no run identity was given, so the hashes could not be checked.',
    };
  }
  const judge = hashJudge(identity);
  const withHash: string[] = [];
  const wrong: string[] = [];
  const unhashed: string[] = [];
  const plainRequired: string[] = [];
  const wrongFields = new Set<string>();
  const wrongParams = new Set<string>();
  const matchedFields = new Set<string>();
  const unhashedFields = new Set<string>();
  const plainRequiredFields = new Set<string>();
  const plainRequiredVendors = new Set<string>();
  const plainAddressFields = new Set<string>();
  const uncheckedFields = new Set<string>();
  for (const hit of hits) {
    let seen = false;
    let bad = false;
    let raw = false;
    let plainHit = false;
    if (hit.vendor === 'meta') {
      for (const id of Object.keys(hit.ids)) if (id !== 'hashedEmail' && id !== 'hashedPhone') uncheckedFields.add(guardFieldName(id));
    }
    for (const [name, value] of Object.entries(hit.params)) {
      const verdict = judge(hit.vendor, name, value);
      if (!verdict) continue;
      const label = fieldLabel(identityParamName(hit.vendor, name));
      if (verdict === 'plain') {
        plainAddressFields.add(label);
        continue;
      }
      if (verdict === 'plainRequired') {
        plainRequiredFields.add(label);
        plainHit = true;
        continue;
      }
      seen = true;
      if (verdict === 'match') {
        matchedFields.add(label);
        continue;
      }
      bad = true;
      if (verdict === 'unhashed') {
        raw = true;
        unhashedFields.add(label);
      } else {
        wrongFields.add(label);
        wrongParams.add(name);
      }
    }
    if (seen) withHash.push(hit.id);
    if (bad) wrong.push(hit.id);
    if (raw) unhashed.push(hit.id);
    if (plainHit) {
      plainRequired.push(hit.id);
      plainRequiredVendors.add(vendorName(hit.vendor));
    }
  }
  const several = hits.length > 1;
  const they = several ? 'they' : 'it';
  const of = (n: number) => (several ? ` (${n} of ${hits.length} hits)` : '');
  if (unhashed.length) {
    return { pass: false, evidence: unhashed, headline: UNMATCHED_HEADLINE, message: `${they} carried an unhashed ${joinLabels(unhashedFields)}${of(unhashed.length)}.` };
  }
  if (wrong.length) {
    const matching = new Set([...matchedFields].filter((f) => !wrongFields.has(f)));
    const message =
      `the hashed ${joinLabels(wrongFields)} values ${they} carried do not match the run identity${of(wrong.length)}. ` +
      `Not matching: ${[...wrongParams].join(', ')}.` +
      (matching.size ? ` Matching: ${joinLabels(matching)}.` : '');
    return { pass: false, evidence: wrong, headline: UNMATCHED_HEADLINE, message };
  }
  if (plainRequired.length) {
    const who = joinLabels(plainRequiredVendors);
    return {
      pass: false,
      evidence: plainRequired,
      headline: UNMATCHED_HEADLINE,
      message: `${they} carried a plain ${joinLabels(plainRequiredFields)}, not a hash${of(plainRequired.length)}. ${who} ${plainRequiredVendors.size > 1 ? 'take' : 'takes'} these hashed.`,
    };
  }
  if (!withHash.length && uncheckedFields.size) {
    return {
      pass: false,
      evidence: hits.map((h) => h.id),
      message: `${several ? 'none of the hits carried a' : 'the hit carried no'} hashed email or phone, only ${joinLabels(uncheckedFields)} that Tagreeve does not check.`,
    };
  }
  if (!withHash.length && plainAddressFields.size) {
    return {
      pass: false,
      evidence: hits.map((h) => h.id),
      message: `${several ? 'none of the hits carried a' : 'the hit carried no'} hashed identity field, only plain ${joinLabels(plainAddressFields)} that Tagreeve does not check.`,
    };
  }
  if (!withHash.length) {
    return {
      pass: false,
      evidence: hits.map((h) => h.id),
      message: `${several ? 'none of the hits carried any' : 'the hit carried no'} identity fields (no hashed or plain email, phone, name or address); matching done server side, for example by a conversions API, is not visible to Tagreeve.`,
    };
  }
  return { pass: true, evidence: withHash, message: `Hashed values in ${withHash.length} hit(s) match the run identity.` };
}

function pageWithoutQuery(page: string | null): string {
  if (!page) return '';
  try {
    const url = new URL(page.startsWith('//') ? `http:${page}` : page);
    return `${url.host}${maskValuePath(url.pathname, '(other)')}`;
  } catch {
    return maskValuePath(page.split(/[?#]/)[0]!.replace(/\s/g, '%20'), '(other)');
  }
}

function flagHost(flag: Flag, ctx: Context): string {
  const urls = [ctx.requests.get(flag.recordIds[0] ?? '')?.url, /\s(\S+)$/.exec(flag.detail)?.[1]];
  for (const url of urls) {
    try {
      if (url) return new URL(url).hostname;
    } catch {
      continue;
    }
  }
  return '';
}

function countByHost(flags: readonly Flag[], ctx: Context): string {
  const counts = new Map<string, number>();
  for (const f of flags) {
    const host = flagHost(f, ctx) || '(unknown host)';
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  return [...counts].map(([host, n]) => `${host} x${n}`).join(', ');
}

/** Built-in checks whose default is not `fail`. */
const DEFAULT_SEVERITY: Partial<Record<BuiltinName, Severity>> = { earlyIdentifiers: 'warn', consentModeSetup: 'warn', consentModeOrder: 'warn', consentStateMismatch: 'warn', earlyIdentityPush: 'warn', idHandover: 'warn', doubleSend: 'warn', clickIdHandover: 'warn', serverContainerRejected: 'warn', serverContainerSilent: 'warn', serverContainerForward: 'warn', tagScriptFailed: 'warn', readOnlyBlocked: 'warn' };

function builtInChecks(
  records: readonly Input[],
  scenario: Scenario,
  ctx: Context,
  addResult: (expectation: string, pass: boolean, evidence: string[], message: string, severity?: Severity, note?: ResultNote, timeJudged?: boolean) => void,
  rejected: ServerContainerRejected | undefined,
  silent: ServerContainerSilent | undefined,
  forward: ServerContainerForward | undefined,
) {
  const add = (name: BuiltinName, pass: boolean, evidence: string[], message: string, note?: ResultNote, timeJudged = false) =>
    addResult(
      `builtin: ${name}`,
      pass,
      evidence,
      message,
      scenario.options.builtins?.[name] ?? DEFAULT_SEVERITY[name] ?? 'fail',
      note,
      timeJudged,
    );
  const flags = records.filter((r) => r.type === 'flag');
  if (records.some((r) => r.type === 'run' && r.readOnly)) {
    const result = readOnlyBlocked(flags);
    add('readOnlyBlocked', result.pass, result.evidence, result.message);
  }

  const unknown = flags.filter((f) => f.kind === 'unknownDestination');
  const allow = scenario.options.allowUnknownDestination;
  const allowedHosts = Array.isArray(allow) ? allow : [];
  const isAllowed = (f: (typeof unknown)[number]) => allow === true || hostMatches(flagHost(f, ctx), allowedHosts);
  const blocked = unknown.filter((f) => !isAllowed(f));
  const allowedCount = unknown.length - blocked.length;
  add(
    'unknownDestination',
    blocked.length === 0,
    blocked.length === 0 ? unknown.map((f) => f.id) : blocked.flatMap((f) => [f.id, ...f.recordIds]),
    blocked.length > 0
      ? `Expected no requests to unknown destinations, found ${blocked.length}: ${countByHost(blocked, ctx)}.`
      : unknown.length > 0
        ? `Unknown destinations allowed by the scenario; ${allowedCount} flagged.`
        : 'Expected no requests to unknown destinations, found none.',
  );

  const sandboxed = ctx.hits.filter((h) => isSandboxPageUrl(h.page));
  add(
    'sandboxPageUrl',
    sandboxed.length === 0,
    sandboxed.map((h) => h.id),
    sandboxed.length === 0
      ? 'Expected no hit to carry a sandbox URL as its page, found none.'
      : `Expected no hit to carry a sandbox URL as its page, found ${sandboxed.length}: ${pageWithoutQuery(sandboxed[0]!.page)}.`,
  );

  for (const check of [deniedIdentifiersCheck, earlyIdentifiersCheck]) {
    const passes = (c: Context) => {
      let pass = true;
      check(scenario, c, (_name, p, _evidence, _message, note) => void (pass = p || note === 'serverSendUnlinked'));
      return pass;
    };
    check(scenario, ctx, (name, pass, evidence, message, note) =>
      add(name, pass, evidence, message, note ?? (pass && passRestsOnProbableLink(ctx, passes) ? 'serverSendProbableLink' : undefined), pass || failureRestsOnProbableLink(ctx, passes)),
    );
  }

  const consentMode = consentModeSetup(
    ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)),
    records.filter((r): r is DataLayerEvent => r.type === 'dataLayerEvent'),
  );
  add('consentModeSetup', consentMode.pass, consentMode.evidence, consentMode.message);

  const order = consentModeOrder({
    dataLayer: ctx.dataLayerEvents,
    hits: ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)),
    epochs: ctx.epochs,
    epochAt: (t) => epochForHit(ctx.epochs, t, ctx.grace),
    expected: scenario.options.consentMode,
  });
  if (order) add('consentModeOrder', order.pass, order.evidence, order.message);

  const mismatch = consentStateMismatch({
    dataLayer: ctx.dataLayerEvents,
    hits: ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)),
    requests: ctx.requests,
    visits: ctx.visits,
  });
  if (mismatch) add('consentStateMismatch', mismatch.pass, mismatch.evidence, mismatch.message);

  const early = earlyIdentityPush(
    records.filter((r): r is DataLayerEvent => r.type === 'dataLayerEvent'),
    (t) => epochForHit(ctx.epochs, t, ctx.grace),
    ctx.identity,
  );
  add('earlyIdentityPush', early.pass, early.evidence, early.message);

  const handover = idHandover(ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)), ctx.requests);
  add('idHandover', handover.pass, handover.evidence, handover.message);

  const doubled = doubleSend({
    dataLayer: ctx.dataLayerEvents,
    hits: ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)),
    requests: ctx.requests,
    visits: ctx.visits,
  });
  if (doubled) add('doubleSend', doubled.pass, doubled.evidence, doubled.message);

  const clicks = clickIdHandover(ctx.hits.filter((h) => !ctx.serverHitIds.has(h.id)), ctx.requests);
  if (clicks) add('clickIdHandover', clicks.pass, clicks.evidence, clicks.message);

  const real = flags.filter((f) => f.kind === 'possibleRealData');
  // Flags from the recorder come from the raw records. Scanning again only adds requests the recorder did not flag.
  const flagged = new Set(real.flatMap((f) => f.recordIds));
  const scope = { siteHost: ctx.siteHost, firstPartyHosts: ctx.firstPartyHosts };
  const leaks = ctx.identity ? findForeignData(ctx.requests.values(), ctx.hits, ctx.identity, [], scope).filter((l) => !flagged.has(l.requestId)) : [];
  const allFindings: Array<RealDataFinding & { evidence: string[]; requestIds: string[] }> = [
    ...real.map((f) => ({ detail: f.detail, data: f.realData, evidence: [f.id, ...f.recordIds], requestIds: f.recordIds })),
    ...leaks.map((l) => ({ detail: l.detail, data: { host: l.host, places: l.places, firstParty: l.firstParty }, evidence: l.evidence, requestIds: [l.requestId] })),
  ];
  const today = runDate(ctx.today);
  const exceptions = (scenario.options.exceptions ?? []).filter((e) => e.check === 'possibleRealData').map((e) => ({ e, active: !exceptionExpired(e, today), matcher: exceptionMatcher(e) }));
  const taken = exceptions.map(() => [] as typeof allFindings);
  const kept: typeof allFindings = [];
  const live = exceptions.flatMap((x, i) => (x.active ? [{ i, matcher: x.matcher }] : []));
  const places = new Map<string, { host: string; path: string } | undefined>();
  const placeOf = (id: string) => {
    if (!places.has(id)) {
      let place: { host: string; path: string } | undefined;
      try {
        const url = new URL(ctx.requests.get(id)?.url ?? '');
        place = { host: url.hostname, path: url.pathname };
      } catch {
        place = undefined;
      }
      places.set(id, place);
    }
    return places.get(id);
  };
  for (const finding of allFindings) {
    // Nothing to look up when no exception can match.
    const place = live.length === 0 ? undefined : finding.requestIds.map(placeOf).find((p) => p !== undefined);
    // Every matching exception counts the finding, and the check loses it once.
    const matching = place ? live.filter((x) => x.matcher(place)).map((x) => x.i) : [];
    for (const i of matching) taken[i]!.push(finding);
    if (matching.length === 0) kept.push(finding);
  }
  const findings: RealDataFinding[] = kept;
  const evidence = kept.flatMap((f) => f.evidence);
  const groups = groupRealData(findings);
  const shownGroups = groups.slice(0, MAX_LISTED);
  const shown = shownGroups.map((g) => g.text).join('; ');
  const more = groups.length > MAX_LISTED ? `; and ${groups.length - MAX_LISTED} more group${groups.length - MAX_LISTED === 1 ? '' : 's'}` : '';
  const landing = shownGroups.some((g) => g.firstParty) ? ' A value sent to a first-party host may come from the landing URL.' : '';
  const problems = findings;
  if (!ctx.identity && real.length === 0) {
    add(
      'possibleRealData',
      false,
      [],
      'Cannot check for data that is not from the run identity: no identity was given and no possibleRealData flags exist.',
    );
  } else {
    add(
      'possibleRealData',
      problems.length === 0,
      evidence,
      problems.length === 0
        ? 'Expected no data that is not from the run identity, found none.'
        : `Expected no data that is not from the run identity, found ${problems.length}: ${shown}${more}.${landing}`,
    );
  }

  ctx.exceptionReport?.push(
    ...exceptions.map(({ e, active }, i) => ({ check: e.check, host: safeHost(e.host), ...(e.path === undefined ? {} : { path: safeText(e.path) }), reason: safeText(e.reason), until: e.until, source: e.source, matches: taken[i]!.length, expired: !active })),
  );
  exceptions.forEach(({ e }, i) => {
    const matched = taken[i]!;
    if (matched.length === 0) return;
    const where = `${safeHost(e.host)}${e.path === undefined ? '' : safeText(e.path)}`;
    addResult(
      'builtin: possibleRealData',
      false,
      matched.flatMap((f) => f.evidence),
      `Exception for ${where} in force until ${e.until} (${safeText(e.reason)}) left ${matched.length} possibleRealData finding${matched.length === 1 ? '' : 's'} out of the check.`,
      'warn',
      'exception',
    );
  });

  const route = identifierRoute(records, ctx.grace, scenario.options.builtins?.identifierRoute, scenario.options.identifierRouteAllow);
  if (route) addResult('builtin: identifierRoute', route.pass, route.evidence, route.message, route.severity, route.note);

  if (rejected) {
    add('serverContainerRejected', rejected.pass, rejected.evidence, rejected.message);
  }
  if (silent) add('serverContainerSilent', silent.pass, silent.evidence, silent.message);
  if (forward) add('serverContainerForward', forward.pass, forward.evidence, forward.message);
  const tagScripts = tagScriptFailed([...ctx.requests.values()], ctx.responses, scenario.options.serverHosts ?? []);
  if (tagScripts) add('tagScriptFailed', tagScripts.pass, tagScripts.evidence, tagScripts.message);
}

const DENIABLE = ['analytics', 'ads', 'adUserData'] as const;

/** Unlinked server hits that carry identifiers, or whose identifiers cannot be read. */
function unlinkedWithIdentifiers(ctx: Context): Hit[] {
  return ctx.hits.filter((h) => isUnlinkedServerHit(h, ctx.index) && (!h.idFields || !h.fields || h.idFields.length > 0 || h.fieldsComplete === false));
}

/** An unlinked hit sent in a granted epoch whose state denies no field is judged by its own send time. A Google hit that states its own consent must not state a field that is not granted. */
function judgedBySendTime(hit: Hit, ctx: Context): boolean {
  if (epochForHit(ctx.epochs, hit.t, ctx.grace)?.label !== 'granted') return false;
  // The label comes from the banner action, the state from the last Consent Mode update: a granted label can hold a denied field.
  const state = effectiveConsentAt(hit, ctx.epochs, ctx.grace);
  if (consentFields.some((f) => state[f] === 'denied')) return false;
  const own = GOOGLE_VENDORS.has(hit.vendor) && consentFields.some((f) => hit.consent[f] !== 'unknown');
  return !own || consentFields.every((f) => hit.consent[f] === 'granted');
}

/** Unlinked server hits that carry identifiers and have no consent state to be judged by. No consent state applies to them. */
function unjudgedIdentifiers(ctx: Context): Hit[] {
  return unlinkedWithIdentifiers(ctx).filter((h) => !judgedBySendTime(h, ctx));
}

function sendTimeNote(ctx: Context): string {
  const n = unlinkedWithIdentifiers(ctx).filter((h) => judgedBySendTime(h, ctx)).length;
  if (n === 0) return '';
  return ` ${n} unlinked server hit${n === 1 ? '' : 's'} judged by ${n === 1 ? 'its' : 'their'} send time (granted).`;
}

function cannotJudgeUnlinked(hits: readonly Hit[], when: string): { evidence: string[]; message: string } {
  const n = hits.length;
  return {
    evidence: hits.map((h) => h.id),
    message: `Cannot evaluate: ${n} server container hit${n === 1 ? ' has' : 's have'} no link to a browser hit and carr${n === 1 ? 'ies' : 'y'} identifiers, so no consent state applies to ${n === 1 ? 'it' : 'them'} ${when}.`,
  };
}

function identifierClasses(vendor: string, idFields: readonly string[], fields: readonly string[], extra: readonly RegExp[]): Map<string, IdentifierClass> {
  const classes = new Map<string, IdentifierClass>(idFields.map((n) => [n, identifierClass(n, vendor)]));
  for (const n of fields) if (!classes.has(n) && extra.some((re) => re.test(n))) classes.set(n, 'analytics');
  return classes;
}

function deniedIdentifiersCheck(
  scenario: Scenario,
  ctx: Context,
  add: (name: BuiltinName, pass: boolean, evidence: string[], message: string, note?: ResultNote) => void,
) {
  const extra = (scenario.options.identifierFields ?? []).map(globToRegExp);
  const leaking: Hit[] = [];
  const unreadable: Hit[] = [];
  const found = new Map<string, Set<string>>();
  for (const hit of ctx.hits) {
    const state = effectiveConsent(hit, ctx);
    if (!DENIABLE.some((f) => state[f] === 'denied')) continue;
    if (!hit.idFields || !hit.fields) {
      unreadable.push(hit);
      continue;
    }
    const classes = identifierClasses(hit.vendor, hit.idFields, hit.fields, extra);
    let flagged = false;
    for (const [name, cls] of classes) {
      const signal = identifierSignal(cls, state);
      if (signal.value !== 'denied') continue;
      flagged = true;
      const key = `${hit.vendor}\0${signal.field}`;
      found.set(key, (found.get(key) ?? new Set()).add(name));
    }
    if (flagged) leaking.push(hit);
    else if (hit.fieldsComplete === false) unreadable.push(hit);
  }
  if (leaking.length > 0) {
    const groups = [...found].map(([key, names]) => {
      const [vendor, signal] = key.split('\0');
      return `${vendor} ${listNames([...names].sort())} (${signal} denied)`;
    });
    const shown = groups.slice(0, MAX_LISTED).join(', ');
    const more = groups.length > MAX_LISTED ? `, and ${groups.length - MAX_LISTED} more` : '';
    const cut = unreadable.length > 0 ? ` ${unreadable.length} more hit${unreadable.length === 1 ? '' : 's'} could not be read.` : '';
    const unjudged = unjudgedIdentifiers(ctx);
    add(
      'deniedIdentifiers',
      false,
      [...leaking.map((h) => h.id), ...unjudged.map((h) => h.id)],
      `${leaking.length} hit${leaking.length === 1 ? ' carries' : 's carry'} identifiers while consent is denied: ${shown}${more}.${cut}${unjudged.length > 0 ? ` ${cannotJudgeUnlinked(unjudged, 'for denied consent').message}` : ''}`,
    );
  } else if (unreadable.length > 0) {
    const unjudged = unjudgedIdentifiers(ctx);
    const notRecorded = unreadable.some((h) => !h.idFields || !h.fields);
    add(
      'deniedIdentifiers',
      false,
      [...unreadable.map((h) => h.id), ...unjudged.map((h) => h.id)],
      `${notRecorded ? NOT_RECORDED : BODY_CUT}: ${unreadable.length} hit${unreadable.length === 1 ? '' : 's'} sent while consent is denied.${unjudged.length > 0 ? ` ${cannotJudgeUnlinked(unjudged, 'for denied consent').message}` : ''}`,
      notRecorded ? 'fieldsNotRecorded' : 'cannotEvaluateBody',
    );
  } else if (unjudgedIdentifiers(ctx).length > 0) {
    const unjudged = unjudgedIdentifiers(ctx);
    const { evidence, message } = cannotJudgeUnlinked(unjudged, 'for denied consent');
    add('deniedIdentifiers', false, evidence, message, 'serverSendUnlinked');
  } else {
    add('deniedIdentifiers', true, [], `Expected no identifiers on hits sent while consent is denied, found none.${sendTimeNote(ctx)}`);
  }
}

/** Hits before the first consent answer. Each field belongs to one check: a denied signal is left to `deniedIdentifiers`, so a hit with one denied and one unknown field is in both results. */
function earlyIdentifiersCheck(
  scenario: Scenario,
  ctx: Context,
  add: (name: BuiltinName, pass: boolean, evidence: string[], message: string, note?: ResultNote) => void,
) {
  const extra = (scenario.options.identifierFields ?? []).map(globToRegExp);
  const early: Hit[] = [];
  const unreadable: Hit[] = [];
  const found = new Map<string, Set<string>>();
  for (const hit of ctx.hits) {
    if (!isBeforeConsent(hit, ctx)) continue;
    if (!hit.idFields || !hit.fields) {
      unreadable.push(hit);
      continue;
    }
    const state = effectiveConsent(hit, ctx);
    let flagged = false;
    for (const [name, cls] of identifierClasses(hit.vendor, hit.idFields, hit.fields, extra)) {
      const signal = identifierSignal(cls, state);
      if (signal.value !== 'unknown') continue;
      flagged = true;
      const key = `${hit.vendor}\0${signal.field}`;
      found.set(key, (found.get(key) ?? new Set()).add(name));
    }
    if (flagged) early.push(hit);
    else if (hit.fieldsComplete === false) unreadable.push(hit);
  }
  const hitsWord = (n: number) => `hit${n === 1 ? '' : 's'}`;
  if (early.length > 0) {
    const groups = [...found].map(([key, names]) => {
      const [vendor, signal] = key.split('\0');
      return `${vendor} ${listNames([...names].sort())} (${signal} unknown)`;
    });
    const shown = groups.slice(0, MAX_LISTED).join(', ');
    const more = groups.length > MAX_LISTED ? `, and ${groups.length - MAX_LISTED} more` : '';
    const cut = unreadable.length > 0 ? ` ${unreadable.length} more ${hitsWord(unreadable.length)} could not be read.` : '';
    const unjudged = unjudgedIdentifiers(ctx);
    add(
      'earlyIdentifiers',
      false,
      [...early.map((h) => h.id), ...unjudged.map((h) => h.id)],
      `${early.length} ${hitsWord(early.length)} ${early.length === 1 ? 'carries' : 'carry'} identifiers before the consent answer: ${shown}${more}.${cut}${unjudged.length > 0 ? ` ${cannotJudgeUnlinked(unjudged, 'before the consent answer').message}` : ''}`,
    );
  } else if (unreadable.length > 0) {
    const unjudged = unjudgedIdentifiers(ctx);
    const notRecorded = unreadable.some((h) => !h.idFields || !h.fields);
    add(
      'earlyIdentifiers',
      false,
      [...unreadable.map((h) => h.id), ...unjudged.map((h) => h.id)],
      `${notRecorded ? NOT_RECORDED : BODY_CUT}: ${unreadable.length} ${hitsWord(unreadable.length)} sent before the consent answer.${unjudged.length > 0 ? ` ${cannotJudgeUnlinked(unjudged, 'before the consent answer').message}` : ''}`,
      notRecorded ? 'fieldsNotRecorded' : 'cannotEvaluateBody',
    );
  } else if (unjudgedIdentifiers(ctx).length > 0) {
    const unjudged = unjudgedIdentifiers(ctx);
    const { evidence, message } = cannotJudgeUnlinked(unjudged, 'before the consent answer');
    add('earlyIdentifiers', false, evidence, message, 'serverSendUnlinked');
  } else {
    add('earlyIdentifiers', true, [], `Expected no identifiers on hits sent before the consent answer, found none.${sendTimeNote(ctx)}`);
  }
}

function siteHostOf(run: Run | undefined): string | undefined {
  try {
    return run?.site ? new URL(run.site).hostname || undefined : undefined;
  } catch {
    return undefined;
  }
}

function identityOf(run: Run | undefined): Identity | undefined {
  const id = run?.identity;
  if (!id) return undefined;
  const fields = ['firstName', 'lastName', 'email', 'phone', 'address1', 'city', 'zip', 'country'];
  const values = id as unknown as Record<string, unknown>;
  return fields.every((f) => typeof values[f] === 'string') ? id : undefined;
}

/** Matches a `*` glob, already split on `*`, by position with no backtracking: the first part must open the text, the last must close it, and each middle one is found after the one before. */
function globMatches(parts: readonly string[], text: string): boolean {
  if (parts.length === 1) return parts[0] === text;
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  if (text.length < first.length + last.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  let at = first.length;
  const end = text.length - last.length;
  for (let i = 1; i < parts.length - 1; i++) {
    const found = text.indexOf(parts[i]!, at);
    if (found < 0 || found + parts[i]!.length > end) return false;
    at = found + parts[i]!.length;
  }
  return true;
}

/** The exception's host and path test, built once per exception. Reads the request's own host and path, never the masked ones. */
function exceptionMatcher(exception: ScenarioException): (place: { host: string; path: string }) => boolean {
  const parts = exception.path?.split('*');
  return ({ host, path }) => hostMatches(host, [exception.host]) && (parts === undefined || globMatches(parts, path));
}

/** A host from a scenario or the config for output: a label that reads as a value prints as (other), as in a finding's host. A leading `*.` stays. */
function safeHost(host: string): string {
  const wildcard = host.startsWith('*.');
  const shown = requestHost(`http://${wildcard ? host.slice(2) : host}/`) ?? OTHER_NAME;
  return wildcard ? `*.${shown}` : shown;
}

/** Text from a scenario or the config for output. When any part of it reads as a value (an email, a phone or a hash, also when written across words, in groups or with dashes, or a segment that reads as a value), the whole text prints as (other): a part cannot be kept without risking the rest. */
function safeText(text: string): string {
  const reads = (t: string) => valueKinds(t).size > 0 || valueKinds(t.replaceAll('-', '.')).size > 0 || valueKinds(t.replace(/\s+/g, '')).size > 0;
  const hasValue = text.split(/[\s/]+/).some((part) => part !== '' && (isValueSegment(part) || reads(part)));
  return hasValue || reads(text) ? OTHER_NAME : text;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

// Content-addressed assets are named /<sha256>.<ext>. That name cannot be told apart from a hashed id used as a
// pixel file name (design §13), so only that exact segment shape is skipped; the rest of the path is still scanned.
const ASSET_TYPES = new Set(['image', 'script', 'stylesheet', 'font', 'media']);
const HASH_FILE_SEGMENT = /\/[0-9a-f]{64}\.[a-z0-9]{1,5}(?=$|\/)/gi;

// A digest inside a file name, after a name and a "-", "_" or ".", is a content hash: the same for every visitor
// (app-<hex>.js). A segment that is only a digest, or "key=<hex>.ext", is not matched and is still scanned. Image
// requests skip .gif too: that is the tracking-pixel name.
const NAMED_HASH_IN_SEGMENT = /(?<=\/[^/=;]+[-_.])[0-9a-f]{64}(?=\.[a-z0-9]{1,8}(?:$|\/))/gi;
const NAMED_HASH_NOT_GIF = /(?<=\/[^/=;]+[-_.])[0-9a-f]{64}(?=\.(?!gif(?:$|\/))[a-z0-9]{1,8}(?:$|\/))/gi;
const NAMED_HASH_TYPES = new Set(['script', 'stylesheet', 'font', 'media', 'fetch', 'xhr']);
// The folder twin: app-<hex>/ in a path that loads code or a style. Only a library-style load, since a folder in a
// request that sends data can hold a visitor's hash.
const NAMED_HASH_IN_FOLDER = /(?<=\/[^/=;]+[-_.])[0-9a-f]{64}(?=\/)/gi;
const NAMED_HASH_FOLDER_TYPES = new Set(['script', 'stylesheet', 'font']);
const HEX64 = /^[0-9a-f]{64}$/i;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

// Blanks only the top-level id and sha256Hash and extensions.persistedQuery.sha256Hash. variables is never touched.
function blankOperation(op: unknown): void {
  if (!isObject(op)) return;
  for (const key of Object.keys(op)) {
    if (/^(?:id|sha256hash)$/i.test(key) && typeof op[key] === 'string' && HEX64.test(op[key] as string)) op[key] = '';
  }
  const extensions = typeof op.extensions === 'string' ? parseJson(op.extensions) : op.extensions;
  if (isObject(extensions) && isObject(extensions.persistedQuery)) {
    const pq = extensions.persistedQuery;
    if (typeof pq.sha256Hash === 'string' && HEX64.test(pq.sha256Hash)) pq.sha256Hash = '';
    if (typeof op.extensions === 'string') op.extensions = JSON.stringify(extensions);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function blankedJson(text: string): string {
  const parsed = parseJson(text);
  if (parsed === undefined || typeof parsed !== 'object' || parsed === null) return text;
  for (const op of Array.isArray(parsed) ? parsed : [parsed]) blankOperation(op);
  return JSON.stringify(parsed);
}

function blankedExtensions(text: string): string {
  const parsed = parseJson(text);
  if (parsed === undefined) return text;
  const wrapper = { extensions: parsed };
  blankOperation(wrapper);
  return JSON.stringify(wrapper.extensions);
}

function blankedParams(params: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  const blanked = new Set<string>();
  for (const [key, value] of params) {
    const name = key.toLowerCase();
    if ((name === 'id' || name === 'sha256hash') && HEX64.test(value) && !blanked.has(name)) {
      blanked.add(name);
      out.append(key, '');
    } else if (key === 'extensions') out.append(key, blankedExtensions(value));
    else out.append(key, value);
  }
  return out;
}

// Only the top-level id, sha256Hash and extensions.persistedQuery.sha256Hash of a GraphQL persisted-query request
// are dropped. Those name a stored query, the same for every visitor. variables and every other key are scanned.
function withoutPersistedQueryIds(url: string, postData: string): { url: string; postData: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url, postData };
  }
  if (!/\/graphql/i.test(parsed.pathname)) return { url, postData };
  if (!/persisted/i.test(parsed.pathname) && !/persistedQuery/.test(parsed.search + postData)) return { url, postData };
  parsed.search = blankedParams(parsed.searchParams).toString();
  let body = postData;
  if (/^\s*[[{]/.test(postData)) body = blankedJson(postData);
  else if (postData.includes('=')) body = blankedParams(new URLSearchParams(postData)).toString();
  return { url: parsed.href, postData: body };
}

const PREFETCH_FILE_TYPES: [RegExp, string][] = [
  [/\.m?js$/i, 'script'],
  [/\.css$/i, 'stylesheet'],
  [/\.(?:woff2?|ttf|otf)$/i, 'font'],
];

// Chromium reports a <link rel="prefetch"> as an `other` request with a `sec-purpose: prefetch` header. Only a GET of a
// script, stylesheet or font file name is read as that load, and so reaches the file-name and folder rules of the scan, never the stable-ID reading. Any other
// `other` request keeps its type, because the folder rule must not hide a hash in a request that sends data.
function loadType(request: Request, pathname: string): string {
  if (request.resourceType !== 'other' || request.method !== 'GET') return request.resourceType;
  const key = Object.keys(request.headers).find((name) => name.toLowerCase() === 'sec-purpose');
  if (key === undefined || !/^prefetch/i.test(request.headers[key]!.trim())) return request.resourceType;
  return PREFETCH_FILE_TYPES.find(([ext]) => ext.test(pathname))?.[1] ?? request.resourceType;
}

// `stable` is the URL as 0.14.1 scans it, which findStableHashes reads; `scan` also masks a folder hash. Both come from one
// parse. The mask is "_" of the same width. An "x" fill can turn a version suffix and a digest that starts with a digit into
// an apparent email domain ("pkg@1.2.3.<digest>"). Deleting the run is no option either: a segment such as "..<digest>"
// would become "..", and URL normalization would then remove the folder before it.
function scannedUrls(request: Request, url: string, isHit: boolean): { stable: string; scan: string } {
  try {
    const parsed = new URL(url);
    const maskNamed = (type: string): void => {
      if (isHit) return;
      if (NAMED_HASH_TYPES.has(type)) parsed.pathname = parsed.pathname.replace(NAMED_HASH_IN_SEGMENT, '');
      else if (type === 'image') parsed.pathname = parsed.pathname.replace(NAMED_HASH_NOT_GIF, '');
    };
    maskNamed(request.resourceType);
    if (ASSET_TYPES.has(request.resourceType)) parsed.pathname = parsed.pathname.replace(HASH_FILE_SEGMENT, '/');
    const stable = parsed.href;
    const type = loadType(request, parsed.pathname);
    if (type !== request.resourceType) {
      maskNamed(type);
      if (ASSET_TYPES.has(type)) parsed.pathname = parsed.pathname.replace(HASH_FILE_SEGMENT, '/');
    }
    if (!isHit && NAMED_HASH_FOLDER_TYPES.has(type)) parsed.pathname = parsed.pathname.replace(NAMED_HASH_IN_FOLDER, (m) => '_'.repeat(m.length));
    return { stable, scan: parsed.href };
  } catch {
    return { stable: url, scan: url };
  }
}

// The query string, without the fragment. Each parameter is scanned on its own so a finding can name it.
function queryOf(url: string): string {
  const start = url.indexOf('?');
  if (start < 0) return '';
  const end = url.indexOf('#', start);
  return url.slice(start + 1, end < 0 ? undefined : end);
}

// First party is decided on the raw host: the masked one may read (other).
function rawHostIsFirstParty(url: string, { siteHost, firstPartyHosts = [] }: ForeignDataOptions): boolean {
  if (siteHost === undefined && firstPartyHosts.length === 0) return false;
  try {
    const { hostname } = new URL(url);
    return hostname !== '' && isFirstPartyHost(hostname, siteHost ?? '', firstPartyHosts);
  } catch {
    return false;
  }
}

// The host a finding names. A label that reads as a value prints as (other).
function requestHost(url: string): string | undefined {
  try {
    const { hostname } = new URL(url);
    if (!hostname) return undefined;
    // A value split on dots has short labels, so the part before the registrable domain is checked whole too.
    const before = hostname.split('.').slice(0, -2).join('.');
    const kinds = valueKinds(before);
    const dottedBefore = valueKinds(before.replaceAll('-', '.'));
    const masked =
      kinds.has('email') || kinds.has('phone') || dottedBefore.has('email') || dottedBefore.has('phone')
        ? [OTHER_NAME, ...hostname.split('.').slice(-2).map((label) => (isValueSegment(label) ? OTHER_NAME : label))].join('.')
        : hostname.split('.').map((label) => (isValueSegment(label) ? OTHER_NAME : label)).join('.');
    // A value split on dots can run into the last two labels, which no label check sees.
    const left = valueKinds(masked);
    if (left.has('email') || left.has('phone')) return OTHER_NAME;
    // valueKinds reads a hyphen as a word break, so a phone split on dots behind a letter and a hyphen is seen only with hyphens read as dots.
    // The masked host is checked, not the raw one, so a safe suffix with an unrelated digit, such as example2.com, still prints.
    const dotted = valueKinds(masked.replaceAll('-', '.'));
    if (dotted.has('email') || dotted.has('phone')) return OTHER_NAME;
    // A label that reads as a value as a whole, such as 123456-555, is masked whole and takes the first group of a phone with it. Its hyphen pieces are read as dots here.
    const labels = hostname.split('.');
    if (!/\d/.test(masked) || !labels.some((label) => label.includes('-') && isValueSegment(label))) return masked;
    const opened = labels.map((label) => (isValueSegment(label) && !label.includes('-') ? OTHER_NAME : label)).join('.');
    const openedKinds = valueKinds(opened.replaceAll('-', '.'));
    return openedKinds.has('email') || openedKinds.has('phone') ? OTHER_NAME : masked;
  } catch {
    return undefined;
  }
}

// Each path segment is also scanned as a value of its own, so a "+" that starts a segment can start a phone.
function pathSegments(url: string): string[] {
  try {
    return new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return [];
  }
}

const BINARY_CONTENT_TYPE = /^(?:application\/(?:octet-stream|gzip|x-gzip|zip|zlib|x-protobuf|protobuf|grpc|msgpack|x-msgpack)|image\/(?!svg\+xml)[^;\s]+|audio\/[^;\s]+|video\/[^;\s]+)\s*(?:;|$)/i;
const BINARY_SHARE = 0.1;
const BINARY_MIN_LENGTH = 16;

// The recorder keeps bodies as UTF-8 decoded text, so most high bytes of a compressed body are U+FFFD. The byte check runs whatever the
// content-type says, because beacons often send compressed bytes as text/plain.
function headersSayBinary(headers: Record<string, string>): boolean {
  const header = (name: string) => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1]?.trim().toLowerCase() ?? '';
  const encoding = header('content-encoding');
  if (encoding !== '' && encoding !== 'identity') return true;
  return BINARY_CONTENT_TYPE.test(header('content-type'));
}

function isBinaryBody(headers: Record<string, string>, body: string): boolean {
  if (headersSayBinary(headers)) return true;
  return isBinaryText(body);
}

function isBinaryText(body: string): boolean {
  if (body.length < BINARY_MIN_LENGTH) return false;
  return binaryShare(body) >= BINARY_SHARE;
}

interface ScanText {
  text: string;
  where: string;
  /** Marks a text named by a raw body path. A hit parameter path names the same value better. */
  leaf?: true;
  /** A JSON path prefix. It names a key, so a phone-shaped run of digits in it is not a value. */
  name?: true;
  /** A leaf of the request URL's query. It never absorbs a body reading, since a different value in the URL keeps its own finding. */
  url?: true;
  /** The leaf texts of the decoded value of an encoded query parameter. They only name a value the outer reading found. */
  inner?: ScanText[];
}

// A leaf is scanned as `name=value` so a key that holds an email is found.
function leafTexts(text: string): ScanText[] {
  const out: ScanText[] = [];
  const isJson = /^\s*[{[]/.test(text);
  if (!isJson) {
    // Raw substrings, so the scan decodes `+` and `%XX` the same way as in the base text.
    for (const segment of text.split('&')) {
      const eq = segment.indexOf('=');
      if (eq < 0 || eq === segment.length - 1) continue;
      const rawName = segment.slice(0, eq).replace(/\[\]|%5B%5D/gi, '');
      const [decoded] = new URLSearchParams(segment).keys();
      out.push({ text: `${rawName}${segment.slice(eq)}`, where: decoded ? guardFieldName(decoded) : 'the body', leaf: true });
    }
    return out;
  }
  const { entries, parsed } = bodyEntries({ postData: text });
  if (parsed) {
    // The ID-key exemptions look at the key right before the value, so a JSON path is cut to its last segment.
    for (const { name, value } of entries) {
      const path = name.split('.');
      path[path.length - 1] = path[path.length - 1]!.replace(/\[\]/g, '');
      const where = guardFieldName(name);
      if (path.length > 1) out.push({ text: path.slice(0, -1).join('.'), where, leaf: true, name: true });
      out.push({ text: `${path[path.length - 1]}=${value}`, where, leaf: true });
    }
  }
  return out;
}

// Headers, preamble, epilogue and text parts stay in the text, so nothing a whole-body scan finds is lost.
// A body that is not binary as a whole keeps every part, whatever a part's headers say, as a whole-body scan reads it.
function withoutBinaryParts(split: MultipartBody, wholeIsBinary: boolean): string {
  const cut = (part: { headers: Record<string, string>; body: string }) => wholeIsBinary && isBinaryBody(part.headers, part.body);
  return split.chunks
    .map(({ raw, part }) => (part && cut(part) ? raw.slice(0, part.bodyStart) : raw))
    .join(`--${split.boundary}`);
}

// A body that is not binary as a whole stays whole, as a whole-body scan reads it. Otherwise only its binary lines are cut.
function withoutBinaryLines(body: string): string {
  if (!isBinaryText(body)) return body;
  return body.split(/(?<=\n)/).filter((line) => !isBinaryText(line.replace(/\r?\n$/, ''))).join('');
}

// The base text is the whole body minus binary pieces. Each part or line also gets leaf texts, so a value reports with its path.
function bodyTexts(headers: Record<string, string>, body: string): ScanText[] {
  if (body === '' || headersSayBinary(headers)) return [];
  const split = splitMultipart(body, headers);
  if (split?.parts.length) {
    const wholeIsBinary = isBinaryText(body);
    const named = split.parts.flatMap((part) => {
      const name = multipartPartName(part);
      if (wholeIsBinary && isBinaryBody(part.headers, part.body)) return [];
      return name === undefined ? leafTexts(part.body) : [{ text: `${name}=${part.body}`, where: guardFieldName(name), leaf: true as const }];
    });
    return [{ text: withoutBinaryParts(split, wholeIsBinary), where: 'the body' }, ...named];
  }
  const isJson = /^\s*[{[]/.test(body) && bodyEntries({ postData: body }).parsed;
  if (!isJson && /[\r\n]/.test(body.trim())) {
    const lines = body.split(/\r?\n/).filter((line) => line.trim() !== '' && !isBinaryText(line));
    return [{ text: withoutBinaryLines(body), where: 'the body' }, ...lines.flatMap(leafTexts)];
  }
  return isBinaryText(body) ? [] : [{ text: body, where: 'the body' }, ...leafTexts(body)];
}

const JSON_ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' };

function jsonUnescaped(text: string): string {
  return text.replace(/\\(?:u([0-9a-f]{4})|(.))/gi, (m, hex?: string, ch?: string) => (hex ? String.fromCharCode(parseInt(hex, 16)) : (JSON_ESCAPES[ch!] ?? m)));
}

function percentLayers(text: string): string[] {
  const layers = [text];
  for (let i = 0; i < 4; i++) {
    const next = text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
    if (next === text) break;
    layers.push((text = next));
  }
  return layers;
}

// The base reads raw characters and a leaf decoded ones, so a JSON escape or a joined name shifts a value's edge. Such a twin is
// merged into the field's finding, never dropped, so nothing a whole-body scan finds is lost. Only a reading from the body itself
// merges. A different value in the URL, or a longer value elsewhere, keeps its own finding.
// Rule: the short value merges when some text form (the body, its percent layers, their JSON-unescaped forms) holds the long value,
// every text form that holds the long value has the short value only inside it, and no base64-decoded reading holds the short
// value outside the long one. A text form without the long value says nothing. At least one text form must hold the long value
// (sawLong); a long value that only a base64-decoded reading holds is not an edge-shifted twin.
interface BodyForms {
  textForms: Set<string>;
  decoded: string[];
}

function bodyForms(raw: string): BodyForms {
  const stripped = raw.replace(/\[\]|%5B%5D/gi, '');
  const textForms = new Set(percentLayers(stripped).flatMap((layer) => [layer, jsonUnescaped(layer)]));
  const decoded = [...textForms].flatMap((form) => readings(form)).filter((form) => !textForms.has(form));
  return { textForms, decoded };
}

function isEdgeShift(a: string, b: string, bodies: readonly BodyForms[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (!long.includes(short)) return false;
  let sawLong = false;
  const ok = bodies.every(({ textForms, decoded }) => {
    return [...textForms, ...decoded].every((text) => {
      if (text.includes(long)) {
        if (textForms.has(text)) sawLong = true;
      } else if (textForms.has(text)) return true;
      const covered: [number, number][] = [];
      for (let i = text.indexOf(long); i >= 0; i = text.indexOf(long, i + 1)) covered.push([i, i + long.length]);
      for (let i = text.indexOf(short); i >= 0; i = text.indexOf(short, i + 1)) {
        if (!covered.some(([from, to]) => i >= from && i + short.length <= to)) return false;
      }
      return true;
    });
  });
  return ok && sawLong;
}

function mergeEdgeReadings(found: Map<string, { kind: string; where: Map<string, number>; urlOnly: boolean }>, bodies: string[]): void {
  const best = (f: { where: Map<string, number> }) => Math.min(...f.where.values());
  const valueOf = (key: string, kind: string) => key.slice(kind.length + 1);
  const fields = [...found].filter(([, f]) => best(f) < 2 && !f.urlOnly);
  let forms: BodyForms[] | undefined;
  for (const [key, f] of [...found]) {
    if (best(f) < 2 || [...f.where.keys()].some((w) => w !== 'the body')) continue;
    const value = valueOf(key, f.kind);
    const twin = fields.find(([k, other]) => other.kind === f.kind && isEdgeShift(valueOf(k, other.kind), value, (forms ??= bodies.map(bodyForms))));
    if (!twin) continue;
    for (const [w, tier] of f.where) twin[1].where.set(w, Math.min(tier, twin[1].where.get(w) ?? tier));
    found.delete(key);
  }
}

// The event ID that Meta's gateway plugin makes. Only this exact form is skipped, and only in the event ID field of the vendor.
const PLUGIN_EVENT_ID = /^ob3_plugin-set_[0-9a-f]{64}$/i;

function isPluginEventIdField(vendor: string, name: string, value: string): boolean {
  return PLUGIN_EVENT_ID.test(value) && ((vendor === 'meta' && name === 'eid') || (vendor === 'meta-gateway' && name === 'event_id'));
}

function decodedForm(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

// Replaces the value of each `eid` pair with nothing and keeps every other byte.
function blankedEidPairs(text: string): string {
  return text
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      return eq > 0 && decodedForm(pair.slice(0, eq)) === 'eid' && PLUGIN_EVENT_ID.test(decodedForm(pair.slice(eq + 1))) ? pair.slice(0, eq + 1) : pair;
    })
    .join('&');
}

// Blanks the top-level `event_id` string of a JSON object body, found by a scan of the raw text so a nested `event_id` is not touched.
function blankedTopLevelEventId(body: string): string {
  let depth = 0;
  let lastKey: string | undefined;
  let out = '';
  for (let i = 0; i < body.length; ) {
    const ch = body[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < body.length && body[j] !== '"') j += body[j] === '\\' ? 2 : 1;
      const token = body.slice(i, j + 1);
      let value: unknown;
      try {
        value = JSON.parse(token);
      } catch {
        return body;
      }
      const isValue = depth === 1 && lastKey !== undefined;
      if (isValue && lastKey === 'event_id' && typeof value === 'string' && PLUGIN_EVENT_ID.test(value)) out += '""';
      else out += token;
      if (depth === 1 && !isValue && /^\s*:/.test(body.slice(j + 1))) lastKey = value as string;
      else if (isValue) lastKey = undefined;
      i = j + 1;
      continue;
    }
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    else if (ch === ',' && depth === 1) lastKey = undefined;
    else if (depth === 1 && lastKey !== undefined && !/[\s:]/.test(ch)) lastKey = undefined;
    out += ch;
    i++;
  }
  return out;
}

function withoutPluginEventId(url: string, postData: string, headers: Record<string, string>, vendors: ReadonlySet<string> | undefined): { url: string; postData: string } {
  if (!vendors) return { url, postData };
  let nextUrl = url;
  let nextBody = postData;
  if (vendors.has('meta')) {
    const start = url.indexOf('?');
    if (start >= 0) {
      const query = queryOf(url);
      nextUrl = url.slice(0, start + 1) + blankedEidPairs(query) + url.slice(start + 1 + query.length);
    }
    const split = postData === '' ? null : splitMultipart(postData, headers);
    if (split?.parts.length) {
      nextBody = split.chunks
        .map(({ raw, part }) => {
          if (!part || multipartPartName(part) !== 'eid' || !PLUGIN_EVENT_ID.test(part.body)) return raw;
          return raw.slice(0, part.bodyStart) + raw.slice(part.bodyStart + part.body.length);
        })
        .join(`--${split.boundary}`);
    } else if (!/^\s*[[{]/.test(postData) && !/[\r\n]/.test(postData.trim())) nextBody = blankedEidPairs(postData);
  }
  if (vendors.has('meta-gateway') && /^\s*\{/.test(nextBody)) nextBody = blankedTopLevelEventId(nextBody);
  return { url: nextUrl, postData: nextBody };
}

const META_ERROR_REPORT_HASH = /(?<=[?&]|%3F|%26|%253F|%2526)(hme(?:=|%3D|%253D))[0-9a-f]{64}(?![0-9a-f])/gi;

/** Blanks the build hash of the config script URL that Meta's library puts in the trace of its error report. The rest of the report is still scanned. */
function withoutMetaBuildHash(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname.toLowerCase() !== 'connect.facebook.net' || !/^\/+log\/error$/.test(parsed.pathname)) return url;
  const start = url.indexOf('?');
  if (start < 0) return url;
  const query = queryOf(url);
  return url.slice(0, start + 1) + query.replace(META_ERROR_REPORT_HASH, '$1') + url.slice(start + 1 + query.length);
}

const META_CONFIG_URL = /^https?:\/\/([^/?#\s]+)(\/signals\/config\/\d+)\?[^\s\x00-\x1f#]*$/i;

function isMetaConfigUrl(text: string): boolean {
  const m = META_CONFIG_URL.exec(text);
  return m !== null && m[1]!.toLowerCase() === 'connect.facebook.net' && /^\/signals\/config\/\d+$/.test(m[2]!);
}

/** Blanks the hash of the `hme` parameter only when the whole value is Meta's config URL, written plainly. A percent-encoded URL is left as it was in 0.14.0.
 *  The hash becomes as many `x` as it had characters, so no text moves and the binary check of a body reads what it read before. */
function blankedConfigValue(text: string): string {
  if (!isMetaConfigUrl(text)) return text;
  const cut = text.indexOf('?') + 1;
  return text.slice(0, cut) + text.slice(cut).replace(/(^|&)(hme=)[0-9a-fA-F]{64}(?=&|$)/g, (_, lead: string, name: string) => `${lead}${name}${'x'.repeat(64)}`);
}

const CONFIG_JSON_START = /^\s*[[{"]/;

// Writes the changed characters of `next` into the raw text of a JSON string, so an escape such as \/ keeps its width. A character that
// the raw text writes as an escape cannot take the change, and then the string stays as it was.
function withDecodedChanges(raw: string, value: string, next: string): string {
  const starts: number[] = [];
  for (let i = 0; i < raw.length; i += raw[i] === '\\' ? (raw[i + 1] === 'u' ? 6 : 2) : 1) starts.push(i);
  starts.push(raw.length);
  if (starts.length - 1 !== value.length || next.length !== value.length) return raw;
  const chars = raw.split('');
  for (let k = 0; k < value.length; k++) {
    if (value[k] === next[k]) continue;
    if (starts[k + 1]! - starts[k]! !== 1) return raw;
    chars[starts[k]!] = next[k]!;
  }
  return chars.join('');
}

// Only string values are edited, never a key. A string that holds JSON is read as JSON, at any depth. The text keeps its length.
function blankedConfigJson(text: string): string {
  if (!CONFIG_JSON_START.test(text) || !/hme/i.test(text)) return text;
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  return text.replace(/"((?:[^"\\]|\\.)*)"(\s*:)?/g, (literal, body: string, key?: string) => {
    if (key || !/hme/i.test(body)) return literal;
    const value = JSON.parse(`"${body}"`) as string;
    const asJson = blankedConfigJson(value);
    const next = asJson !== value ? asJson : blankedConfigValue(value);
    return next === value ? literal : `"${withDecodedChanges(body, value, next)}"`;
  });
}

// A body of two or more lines that each parse as JSON, such as the batch format of a logging endpoint, is blanked line by line.
// A body that parses as one document, such as pretty-printed JSON, takes the single-document path.
function blankedJsonLines(text: string): string | undefined {
  const parts = text.replace(/\r?\n$/, '').split(/(\r?\n)/);
  if (parts.length < 3) return undefined;
  for (let i = 0; i < parts.length; i += 2) {
    try {
      JSON.parse(parts[i]!);
    } catch {
      return undefined;
    }
  }
  const trailing = /\r?\n$/.exec(text)?.[0] ?? '';
  return parts.map((part, i) => (i % 2 === 0 ? blankedConfigJson(part) : part)).join('') + trailing;
}

// A pair counts only when its name looks like a field name, so prose that holds an equals sign is not read as a form.
function blankedConfigPairs(text: string): string {
  return text
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      return eq <= 0 || !/^[\w.[\]%+-]+$/.test(pair.slice(0, eq)) ? pair : pair.slice(0, eq + 1) + blankedConfigValue(pair.slice(eq + 1));
    })
    .join('&');
}

function isFormContentType(headers: Record<string, string>): boolean {
  const key = Object.keys(headers).find((name) => name.toLowerCase() === 'content-type');
  return key !== undefined && /^\s*application\/x-www-form-urlencoded\s*(;|$)/i.test(headers[key]!);
}

/** Blanks the build hash of Meta's config URL where that URL is a whole value: the request URL, a query, form or multipart text value, or a JSON string at any depth. */
function withoutMetaConfigHash(url: string, postData: string, headers: Record<string, string>): { url: string; postData: string } {
  let nextUrl = url;
  const hash = url.indexOf('#');
  const end = hash < 0 ? url.length : hash;
  const start = url.indexOf('?');
  if (start >= 0 && start < end) {
    const whole = blankedConfigValue(url.slice(0, end));
    nextUrl = (whole !== url.slice(0, end) ? whole : url.slice(0, start + 1) + blankedConfigPairs(queryOf(url))) + url.slice(end);
  }
  if (postData === '' || !/hme/i.test(postData)) return { url: nextUrl, postData };
  let nextBody = postData;
  const split = splitMultipart(postData, headers);
  const lines = split?.parts.length ? undefined : blankedJsonLines(postData);
  if (split?.parts.length) {
    nextBody = split.chunks
      .map(({ raw, part }) => {
        if (!part || multipartPartName(part) === undefined || /\bfilename\*?=/i.test(part.headers['content-disposition'] ?? '')) return raw;
        const asJson = blankedConfigJson(part.body);
        const blanked = asJson !== part.body ? asJson : blankedConfigValue(part.body);
        return raw.slice(0, part.bodyStart) + blanked + raw.slice(part.bodyStart + part.body.length);
      })
      .join(`--${split.boundary}`);
  } else if (lines !== undefined) nextBody = lines;
  else if (CONFIG_JSON_START.test(postData)) nextBody = blankedConfigJson(postData);
  else if (isFormContentType(headers) && !/[\r\n]/.test(postData.trim())) nextBody = blankedConfigPairs(postData);
  return { url: nextUrl, postData: nextBody };
}

export interface ForeignData {
  /** `push` findings come from a `dataLayer` push, `request` findings from a request and its hits. */
  source: 'request' | 'push';
  /** The request ID, or the push ID for a `push` finding. */
  requestId: string;
  detail: string;
  /** The request, its hits and its step. */
  evidence: string[];
  /** The request host with value-like labels masked. Absent for a push or a request without a host. */
  host?: string;
  /** Every place the finding names, before the cap `detail` applies. */
  places: string[];
  /** The raw request host is first party. Always false without `options`. */
  firstParty: boolean;
}

export interface ForeignDataOptions {
  siteHost?: string;
  firstPartyHosts?: readonly string[];
}

/** Finds email, phone and hash values in requests and hits that are not the identity's own. Takes raw records. */
export function findForeignData(requests: Iterable<Request>, hits: readonly Hit[], identity: Identity, dataLayerEvents: readonly DataLayerEvent[] = [], options: ForeignDataOptions = {}): ForeignData[] {
  // `stable` holds the texts before the plugin event ID and Meta's build hash are blanked, because findStableHashes must not change with the blanking.
  const byRequest = new Map<string, { texts: ScanText[]; stable: ScanText[]; hitIds: string[]; stepId: string | null; push?: true; host?: string; firstParty?: boolean }>();
  const slot = (key: string, stepId: string | null) => {
    let entry = byRequest.get(key);
    if (!entry) byRequest.set(key, (entry = { texts: [], stable: [], hitIds: [], stepId }));
    return entry;
  };
  const vendorsByRequest = new Map<string, Set<string>>();
  for (const hit of hits) {
    const set = vendorsByRequest.get(hit.requestId) ?? new Set<string>();
    set.add(hit.vendor);
    vendorsByRequest.set(hit.requestId, set);
  }
  for (const event of dataLayerEvents) {
    const entry = slot(event.id, event.stepId);
    entry.push = true;
    const body = JSON.stringify(event.args);
    entry.texts.push({ text: body, where: 'the body' }, ...leafTexts(body));
    for (const t of entry.texts) entry.stable.push(t);
  }
  const hitRequests = new Set(hits.map((h) => h.requestId));
  for (const request of requests) {
    if (request.resourceType === 'script' && isLibraryLoadPath(pathOf(request.url))) continue;
    const persisted = withoutPersistedQueryIds(request.url, request.postData ?? '');
    const { stable: url, scan: scanUrl } = scannedUrls(request, persisted.url, hitRequests.has(request.id));
    const entry = slot(request.id, request.stepId);
    entry.host = requestHost(request.url);
    entry.firstParty = rawHostIsFirstParty(request.url, options);
    const requestTexts = (u: string, body: string): ScanText[] => {
      const innerByName = new Map<string, ScanText[]>();
      for (const { name, kind, text } of encodedQueryValues(u)) {
        const inner = kind === 'path' ? leafTexts(text.slice(text.indexOf('?') + 1)) : leafTexts(text);
        const key = guardFieldName(name);
        innerByName.set(key, [...(innerByName.get(key) ?? []), ...inner]);
      }
      return [
        ...[u, ...pathSegments(u)].map((text) => ({ text, where: 'the URL' })),
        ...leafTexts(queryOf(u)).map((t) => {
          // Only a pair that is itself encoded gets inner texts, so a plain pair of the same name keeps its own place.
          const inner = encodedQueryValues(`https://x.example/?${t.text}`).length > 0 ? innerByName.get(t.where) : undefined;
          return { ...t, url: true as const, ...(inner ? { inner } : {}) };
        }),
        ...bodyTexts(request.headers, body),
      ];
    };
    const pluginBlanked = withoutPluginEventId(scanUrl, persisted.postData, request.headers, vendorsByRequest.get(request.id));
    const blanked = withoutMetaConfigHash(withoutMetaBuildHash(pluginBlanked.url), pluginBlanked.postData, request.headers);
    const rawTexts = requestTexts(url, persisted.postData);
    // A loop, not a spread: a body of 130000 pairs overflows the stack.
    for (const t of rawTexts) entry.stable.push(t);
    for (const t of blanked.url === url && blanked.postData === persisted.postData ? rawTexts : requestTexts(blanked.url, blanked.postData)) entry.texts.push(t);
  }
  for (const hit of hits) {
    const entry = slot(hit.requestId, hit.stepId);
    entry.hitIds.push(hit.id);
    for (const [key, value] of Object.entries(hit.params)) {
      const text = { text: `${key}=${value}`, where: guardFieldName(key) };
      entry.stable.push(text);
      entry.texts.push(isPluginEventIdField(hit.vendor, key, String(value)) ? { ...text, text: `${key}=` } : text);
    }
  }
  const stableFrom = (entries: Iterable<[string, { stable: ScanText[] }]>) =>
    findStableHashes([...entries].flatMap(([requestId, entry]) => entry.stable.map(({ text }) => ({ requestId, text }))));
  // Request findings must not depend on pushes, so a push never changes the possibleRealData check or the exit code.
  const requestStable = stableFrom([...byRequest].filter(([, entry]) => !entry.push));
  const pushStable = stableFrom(byRequest);
  const out: ForeignData[] = [];
  for (const [requestId, entry] of byRequest) {
    const found = new Map<string, { kind: string; where: Map<string, number>; urlOnly: boolean; plain: Set<string> }>();
    for (const { text, where, leaf, name, url, inner } of entry.texts) {
      const tier = where === 'the URL' || where === 'the body' ? 2 : leaf ? 1 : 0;
      for (const m of scan(text, identity, { stableHashes: entry.push ? pushStable : requestStable })) {
        if (name && m.kind === 'phone') continue;
        const key = `${m.kind}:${m.value}`;
        const seen = found.get(key) ?? { kind: m.kind, where: new Map<string, number>(), urlOnly: true, plain: new Set<string>() };
        if (!url && tier < 2) seen.urlOnly = false;
        seen.where.set(where, Math.min(tier, seen.where.get(where) ?? tier));
        if (!inner) seen.plain.add(where);
        found.set(key, seen);
      }
    }
    if (found.size === 0) continue;
    // The outer reading found the values. An inner field of an encoded parameter only gives the place a better name.
    for (const { where: outer, inner } of entry.texts) {
      if (!inner) continue;
      const named = new Map<string, Set<string>>();
      for (const { text, where, name } of inner) {
        // A pair with no name is not a field, so the outer key stays.
        if (where === 'the body') continue;
        for (const m of scan(text, identity, { stableHashes: entry.push ? pushStable : requestStable })) {
          if (name && m.kind === 'phone') continue;
          const key = `${m.kind}:${m.value}`;
          if (!found.get(key)?.where.has(outer)) continue;
          named.set(key, (named.get(key) ?? new Set()).add(where));
        }
      }
      for (const [key, names] of named) {
        const seen = found.get(key)!;
        const tier = seen.where.get(outer)!;
        // A plain field or hit parameter with this name that holds the value keeps its place.
        if (!seen.plain.has(outer)) seen.where.delete(outer);
        for (const n of names) seen.where.set(n, Math.min(tier, seen.where.get(n) ?? tier));
      }
    }
    mergeEdgeReadings(
      found,
      entry.texts.filter((t) => t.where === 'the body' && !t.leaf).map((t) => t.text),
    );
    const kinds = [...new Set([...found.values()].map((f) => f.kind))].join(', ');
    const places = new Set<string>();
    for (const { where } of found.values()) {
      const best = Math.min(...where.values());
      for (const [w, tier] of where) if (tier === best) places.add(w);
    }
    const shown = [...places].map((w) => (entry.push && w === 'the body' ? 'the push' : w)).sort();
    const in_ = shown.length > 5 ? `${shown.slice(0, 5).join(', ')} and ${shown.length - 5} more` : shown.join(', ');
    const step = entry.stepId ? ` in step ${entry.stepId}` : '';
    out.push({
      source: entry.push ? 'push' : 'request',
      requestId,
      detail: `${entry.push ? 'dataLayer push' : 'request'} ${requestId}${step} carries ${found.size} ${kinds} value(s) that are not from the run identity, in ${in_}${entry.host ? ` at ${entry.host}` : ''}`,
      evidence: [requestId, ...entry.hitIds, ...(entry.stepId ? [entry.stepId] : [])],
      ...(entry.host === undefined || entry.push ? {} : { host: entry.host }),
      places: shown,
      firstParty: !entry.push && entry.firstParty === true,
    });
  }
  return out;
}

/** Places each non-Google hit in the epoch `evaluate` would judge it by. Google hits carry their own consent. */
export function placeHitsInEpochs(
  hits: readonly Hit[],
  epochs: readonly ConsentEpoch[],
  graceMs = DEFAULT_GRACE_MS,
  index?: JudgeIndex,
): Map<Hit, ConsentEpoch | undefined> {
  const sorted = [...epochs].sort((a, b) => a.startT - b.startT);
  const placed = (h: Hit) => {
    const t = index ? judgedAt(h, index) : h.t;
    return t === undefined ? undefined : epochForHit(sorted, t, graceMs);
  };
  return new Map(hits.filter((h) => !GOOGLE_VENDORS.has(h.vendor) || (index && isServerHit(h, index))).map((h) => [h, placed(h)]));
}
