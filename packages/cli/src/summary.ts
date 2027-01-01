import { guardFieldName, maskValuePath, OTHER_NAME, platformHostFor } from '@tagreeve/decoders';
import { canaryPool, type FlagKind, type HitLinkMiss, type Result, type ResultNote, type RunRecords, type ServerContainerErrorClass, type Severity } from '@tagreeve/core';
import { expectedTagsOf, type ExceptionReport, SERVER_CONTAINER_IDLE_MESSAGE, isServerHit, judgeIndex, labelKind, listWithMore, NO_EVENT, hasNotJudgedNote, pushShapes, rejectedCounts, summarizeTags, tagLabel, viaHitOf, type PushShape, type PushShapes, type TagsContainerSummary } from '@tagreeve/expect';
import { blockedVendorsOf, countChangeText, foldRunPathWarnings, markBlockedRemovals } from './diff.ts';
import { formatDefaultsLine, type DefaultUsed } from './defaults.ts';
import { NOTE_TEXT } from './report/model.ts';

export interface BaselineSummary {
  /** A key or tuple is on one side only. */
  drift: boolean;
  added: number;
  removed: number;
  countChanges: number;
  warnings: string[];
  changes: string[];
  /** Set when the baseline has optional keys: the ones this run lacks. A note, not drift. */
  optionalMissing?: OptionalMissing[];
  /** Set when the run's container asked Google for fewer destinations than the baseline's records did. Not drift. */
  serverContainer?: { destination: { run: number; baseline: number } };
}

export interface OptionalMissing {
  vendor: string;
  event: string;
  epoch: string;
  page?: string;
}

/** Counts only. Never the config, a container ID or a host name. */
export interface ServerContainerSummary {
  /** The vendor calls the container sent on, as hits. */
  calls: number;
  exact: number;
  probable: number;
  unlinked: number;
  /** Requests the proxy forwarded to Google. */
  forwarded: number;
  /** Why the calls that are not `exact` are not: each such call counts once under each rule. */
  notExact: NotExactCounts;
  error?: ServerContainerErrorClass;
  /** Stape loader requests sent to the container at their real path. */
  loaderUnwrapped?: number;
  /** Calls the recording missed. Absent for a record written before the count. */
  unrecorded?: { late: number; incomplete: number };
}

export interface NotExactCounts {
  eventId: Record<HitLinkMiss['eventId'], number>;
  clientId: Record<HitLinkMiss['clientId'], number>;
}

export interface Summary {
  runId: string;
  /** From `--label`. */
  label?: string;
  path: string;
  /** Files used because their flag was not given. Absent when none. */
  defaults?: DefaultUsed[];
  /** Every result passed, warnings included, and the run shows no baseline drift. */
  pass: boolean;
  /** No result failed at `fail` severity and the run shows no baseline drift. The exit code is 0 exactly when this is true. */
  ok: boolean;
  hits: Record<string, Record<string, number>>;
  /** Masked shapes of the pushes to the dataLayer. Absent when the run recorded none. */
  dataLayer?: PushShapes;
  /** Per container and side (a server entry has the key `<container>/server`): the tags that reported and, for the override container, the expected tags that did not. Names are masked. Absent without reports or a GTM override. */
  tags?: Record<string, TagsContainerSummary>;
  epochs: { label: string; state?: string; startT: number; endT: number | null }[];
  flags: { kind: string; detail: string }[];
  /** Optional fill entries that were skipped because the field was not on the page. */
  skippedFields?: { step: string; selector: string }[];
  results: { expectation: string; pass: boolean; severity: Severity; message: string | undefined; note?: ResultNote; evidence: string[] }[];
  /** Set when the run planted canaries: their names, then `email` and `phone`. Never a value. */
  canaries?: string[];
  /** Set when a payment step typed a provider's documented test card. Names only. */
  testPayment?: { provider: string; host: string; testMode: 'declared' | 'marker' };
  /** Set when a stand-in container of the test seam answered in place of a real server container. */
  testServerContainer?: true;
  /** Counts of writes prevented during a read-only run. */
  readOnly?: { blocked: number; answeredInPage: number };
  /** Set when the run used `--server-container`. */
  serverContainer?: ServerContainerSummary;
  /** Set when the scenario or the project config lists exceptions: each with its source, match count and whether it had expired. */
  exceptions?: ExceptionReport[];
  /** Set when the run was compared with a baseline. */
  baseline?: BaselineSummary;
  /** Set when `--identity-out` wrote the identity file: its path only, never a value in it. */
  identityOut?: string;
}

const EVIDENCE_CAP = 5;
const PATH_EXAMPLES = 3;
const SANDBOX_PATH_EXAMPLES = 1;
const PURPOSE_ORDER = ['telemetry', 'checkout', 'payments', 'cdn'] as const;
const GROUPED_KINDS = new Set(['unknownDestination', 'firstPartySubdomain']);

/** Replaces every form of a canary value, not only the raw one, so an event name never carries a canary. */
export function maskCanaries(text: string, canaries: RunRecords['run']['canaries'] = []): string {
  if (canaries.length === 0) return text;
  const forms = [...canaryPool(canaries, null).forms].sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [form, name] of forms) out = out.split(form).join(`(url param ${name})`);
  return out;
}

export function countHits(hits: RunRecords['hits'], canaries: RunRecords['run']['canaries'] = []): Summary['hits'] {
  const out: Summary['hits'] = {};
  for (const hit of hits) {
    const events = (out[hit.vendor] ??= {});
    const name = maskCanaries(hit.event ?? '(no event)', canaries);
    events[name] = (events[name] ?? 0) + 1;
  }
  return out;
}

function stateName(state: RunRecords['consentEpochs'][number]['state']): string {
  const known = Object.values(state).filter((v) => v !== 'unknown');
  if (known.length === 0) return 'unknown';
  return known.every((v) => v === known[0]) ? known[0]! : 'mixed';
}

function testPaymentOf(records: RunRecords): Summary['testPayment'] {
  const payment = (records.steps ?? []).find((s) => s.payment)?.payment;
  return payment && { provider: payment.provider, host: new URL(records.run.site).hostname, testMode: payment.testMode ?? 'marker' };
}

function notExactCounts(hits: RunRecords['hits']): NotExactCounts {
  const out: NotExactCounts = {
    eventId: { none: 0, noMatch: 0, several: 0 },
    clientId: { noClientId: 0, noSameKeyHit: 0, severalSameKeyHits: 0, answeredBefore: 0, concurrentRequest: 0 },
  };
  for (const { linkMiss } of hits) {
    if (!linkMiss) continue;
    out.eventId[linkMiss.eventId] += 1;
    out.clientId[linkMiss.clientId] += 1;
  }
  return out;
}

function serverContainerOf(records: RunRecords): ServerContainerSummary | undefined {
  const container = records.run.serverContainer;
  if (!container) return undefined;
  const index = judgeIndex(records.hits, records.requests);
  const sent = records.hits.filter((h) => isServerHit(h, index));
  const linked = sent.filter((h) => viaHitOf(h, index));
  const { serverjs, config, destination } = container.passThrough;
  return {
    calls: sent.length,
    exact: linked.filter((h) => h.via?.confidence === 'exact').length,
    probable: linked.filter((h) => h.via?.confidence === 'probable').length,
    unlinked: sent.length - linked.length,
    forwarded: serverjs + config + destination,
    notExact: notExactCounts(sent),
    ...(container.error && { error: container.error }),
    ...(container.loaderUnwrapped && { loaderUnwrapped: container.loaderUnwrapped.requests }),
    ...(container.unrecorded && { unrecorded: { ...container.unrecorded } }),
  };
}

export function buildSummary(records: RunRecords, results: Result[], path: string, exceptions: readonly ExceptionReport[] = []): Summary {
  const testPayment = testPaymentOf(records);
  const serverContainer = serverContainerOf(records);
  const dataLayer = pushShapes({ steps: records.steps, dataLayerEvents: records.dataLayerEvents ?? [] });
  for (const step of dataLayer.steps) for (const shape of step.events) shape.event = maskCanaries(shape.event, records.run.canaries);
  const tags = summarizeTags(records.tagReports ?? [], expectedTagsOf(records.run));
  return {
    runId: records.run.id,
    ...(records.run.label !== undefined && { label: records.run.label }),
    path,
    ...(exceptions.length > 0 && { exceptions: [...exceptions] }),
    pass: results.every((r) => r.pass),
    ok: results.every(passesGate),
    hits: countHits(records.hits, records.run.canaries),
    ...(dataLayer.pushes > 0 && { dataLayer }),
    ...(tags && { tags }),
    epochs: records.consentEpochs.map((e) => ({ label: e.label, state: stateName(e.state), startT: e.startT, endT: e.endT })),
    flags: records.flags.map((f) => ({ kind: f.kind, detail: redactFlagDetail(f.detail, f.kind) })),
    ...(records.run.canaries && { canaries: [...records.run.canaries.map((c) => c.name), 'email', 'phone'] }),
    ...(testPayment && { testPayment }),
    ...(records.run.testServerContainer && { testServerContainer: true as const }),
    ...(serverContainer && { serverContainer }),
    ...(records.run.readOnly && { readOnly: {
      blocked: records.flags.filter((f) => f.kind === 'readOnlyBlocked').reduce((n, f) => n + Number(/^Read-only mode blocked (\d+) /.exec(f.detail)?.[1] ?? 0), 0),
      answeredInPage: (records.requests ?? []).filter((r) => r.initiator === 'unload' && r.outcome === 'stubbed' && !['GET', 'HEAD', 'OPTIONS'].includes(r.method.toUpperCase())).length,
    } }),
    skippedFields: (records.steps ?? []).flatMap((s) => (s.skippedFields ?? []).map((selector) => ({ step: s.label, selector }))),
    results: results.map((r) => ({ expectation: r.expectation, pass: r.pass, message: r.message, ...(r.note && { note: r.note }), evidence: r.evidence, severity: r.severity ?? 'fail' })),
  };
}

export function applyBaseline(summary: Summary, baseline: BaselineSummary): void {
  summary.baseline = baseline;
  if (baseline.drift) {
    summary.pass = false;
    summary.ok = false;
  }
}

function passesGate(r: { pass: boolean; severity?: Severity }): boolean {
  return r.pass || r.severity === 'warn';
}

export function exitCodeFor(results: Result[]): 0 | 1 {
  return results.every(passesGate) ? 0 : 1;
}

const ROUTE_LINES = 5;

function formatFlags(flags: Summary['flags']): string[] {
  const lines: string[] = [];
  const groups = new Map<string, { kind: string; host: string; count: number; paths: Set<string> }>();
  let realData = 0;
  let realDataPush = 0;
  let routes = 0;
  for (const f of flags) {
    if (f.kind === 'identifierRoute') {
      routes += 1;
      if (routes <= ROUTE_LINES) lines.push(`  identifierRoute: ${f.detail}`);
      continue;
    }
    if (f.kind === 'possibleRealData') {
      realData += 1;
      continue;
    }
    if (f.kind === 'possibleRealDataPush') {
      realDataPush += 1;
      continue;
    }
    if (f.kind === 'platformHost' && platformOf(f)) continue;
    const target = groupTarget(f);
    if (!target) {
      lines.push(`  ${f.kind}: ${f.detail}`);
      continue;
    }
    const { label, url } = target;
    const key = `${f.kind} ${label}`;
    const group = groups.get(key) ?? { kind: f.kind, host: label, count: 0, paths: new Set() };
    group.count += 1;
    group.paths.add(url.pathname);
    groups.set(key, group);
  }
  for (const { kind, host, count, paths } of groups.values()) {
    const shown = [...paths].slice(0, kind === 'sandboxPageUrl' ? SANDBOX_PATH_EXAMPLES : PATH_EXAMPLES);
    const more = paths.size - shown.length;
    lines.push(`  ${kind}: ${host} x${count} (${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''})`);
  }
  if (routes > ROUTE_LINES) lines.push(`  ${routes - ROUTE_LINES} more routes in the record`);
  if (realData > 0) lines.push(`  possibleRealData: x${realData}`);
  if (realDataPush > 0) lines.push(`  possibleRealDataPush: x${realDataPush}`);
  lines.push(...platformHostLines(flags));
  return lines;
}

const URL_TOKEN = /[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const URL_PARTS = /^(?:(?:([a-z][a-z0-9+.-]*:)?\/\/)([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#.*)?$/is;
// The URL runs to the end of the detail, so a space inside it does not end it.
const RECEIVED_PAGE = /^(\S+ received )(.+)( as the page)$/s;
// A kind not listed here is masked by default, so a new kind cannot leak a URL at the end of its detail.
const PROSE_KINDS = new Set(['possibleRealData', 'possibleRealDataPush', 'unloadGap', 'netLogUnreadable', 'serverContainerFailed', 'dataLayerReassigned', 'dataLayerNotHooked', 'dataLayerIncomplete', 'identifierRoute', 'canarySearch', 'vendorHostBlocked', 'undecodedPayload']);
const URL_AT_END = /^(.*?(?:\b[A-Z]+ |: ))((?:[a-z][a-z0-9+.-]*:)?\/\/.*|\/.*)$/s;

// A raw name is checked, so a decoded `&`, `=`, `?` or space cannot break the shape. A bare item may be a value.
function queryName(pair: string): string {
  const eq = pair.indexOf('=');
  return eq < 0 ? OTHER_NAME : guardFieldName(pair.slice(0, eq));
}

/** `scheme://host/path?name&name`, or the relative form: no credentials, query values or fragment, value-like path segments and query names shown as `(other)`. */
function redactUrl(raw: string): string {
  const [, scheme = '', authority, path = '', query] = URL_PARTS.exec(raw)!;
  const origin = authority === undefined ? '' : `${scheme}//${authority.slice(authority.lastIndexOf('@') + 1).replace(/\s/g, '')}`;
  const names = new Set((query ?? '').split('&').filter(Boolean).map(queryName));
  return `${origin}${maskValuePath(path.replace(/\s/g, '%20'), OTHER_NAME)}${names.size > 0 ? `?${[...names].join('&')}` : ''}`;
}

/** Replaces each URL in a flag detail and keeps the words around it, so the host parsers still match. */
export function redactFlagDetail(detail: string, kind: FlagKind): string {
  const page = RECEIVED_PAGE.exec(detail);
  if (page) return `${page[1]}${redactUrl(page[2]!)}${page[3]}`;
  const tail = PROSE_KINDS.has(kind) ? null : URL_AT_END.exec(detail);
  if (tail) return `${tail[1]}${redactUrl(tail[2]!)}`;
  return detail.replace(URL_TOKEN, redactUrl);
}

function groupTarget(flag: Summary['flags'][number]): { label: string; url: URL } | undefined {
  if (GROUPED_KINDS.has(flag.kind)) {
    const url = parseUrl(/\s(\S+)$/.exec(flag.detail)?.[1]);
    return url && { label: url.host, url };
  }
  if (flag.kind === 'sandboxPageUrl') {
    const match = /^(\S+) received (\S+) as the page$/.exec(flag.detail);
    const url = parseUrl(match?.[2]);
    return match && url ? { label: match[1]!, url } : undefined;
  }
  return undefined;
}

function parseUrl(text: string | undefined): URL | undefined {
  try {
    return text ? new URL(text) : undefined;
  } catch {
    return undefined;
  }
}

export function formatDuration(ms: number): string {
  const rounded = Math.round(ms);
  return rounded < 1000 ? `${rounded} ms` : `${(ms / 1000).toFixed(1)} s`;
}

const SERVER_CONTAINER_LIMITS =
  '  Not shown: Stape-only features, tags that need the hosting layer, unpublished workspaces, calls no decoder matched (flagged unknown)';

function rejectedSuffix(summary: Summary): string {
  const result = summary.results.find((r) => r.expectation === 'builtin: serverContainerRejected');
  const counts = result && !result.pass ? rejectedCounts(result.message) : null;
  return counts ? `; ${counts.rejected} of ${counts.counted} requests rejected` : '';
}

function serverContainerLines(summary: Summary): string[] {
  const { serverContainer: c, testServerContainer } = summary;
  const head = testServerContainer ? 'stand-in container (test seam)' : c?.error ? `failed (${c.error})` : 'image ok';
  if (!c) return testServerContainer ? [`Server container: ${head}${rejectedSuffix(summary)}`] : [];
  const error = testServerContainer && c.error ? `, failed (${c.error})` : '';
  const calls = `${c.calls} vendor call${c.calls === 1 ? '' : 's'}, ${c.exact} linked exactly, ${c.probable} probable, ${c.unlinked} unlinked`;
  const loader = c.loaderUnwrapped ? `; ${c.loaderUnwrapped} Stape loader request${c.loaderUnwrapped === 1 ? '' : 's'} sent as their real path` : '';
  const late = c.unrecorded?.late ? `; ${c.unrecorded.late} call${c.unrecorded.late === 1 ? '' : 's'} after the recording stopped, not recorded` : '';
  const cut = c.unrecorded?.incomplete ? `; ${c.unrecorded.incomplete} call${c.unrecorded.incomplete === 1 ? '' : 's'} cut off before ${c.unrecorded.incomplete === 1 ? 'it' : 'they'} ${c.unrecorded.incomplete === 1 ? 'was' : 'were'} read` : '';
  return [`Server container: ${head}${error}; ${calls}; ${c.forwarded} request${c.forwarded === 1 ? '' : 's'} forwarded to Google${c.error ? '' : rejectedSuffix(summary)}${loader}${late}${cut}`, SERVER_CONTAINER_LIMITS];
}

const DATALAYER_EVENTS_SHOWN = 3;

export function dataLayerLabelRank({ event, kind }: PushShape): number {
  const label = kind === 'gtag' ? labelKind(event) : 'event';
  if (label === 'consent') return 1;
  if (label === 'gtag') return 2;
  return event.startsWith('gtm.') ? 3 : 0;
}

function dataLayerLine({ pushes, steps }: PushShapes): string {
  const ranks = new Map<string, number>();
  for (const shape of steps.flatMap((s) => s.events)) {
    if (shape.event !== NO_EVENT) ranks.set(shape.event, Math.min(ranks.get(shape.event) ?? Infinity, dataLayerLabelRank(shape)));
  }
  const events = [...ranks.keys()].sort((a, b) => ranks.get(a)! - ranks.get(b)! || (a < b ? -1 : a > b ? 1 : 0));
  const shown = events.slice(0, DATALAYER_EVENTS_SHOWN).join(', ');
  const list = events.length > 0 ? ` (${shown}${events.length > DATALAYER_EVENTS_SHOWN ? ', …' : ''})` : '';
  return `dataLayer: ${pushes} push${pushes === 1 ? '' : 'es'}, ${events.length} event${events.length === 1 ? '' : 's'}${list}; shapes in --json`;
}

const TAGS_SHOWN = 5;

function tagList(items: string[]): string {
  return listWithMore(items, TAGS_SHOWN);
}

function tagsLine(key: string, entry: TagsContainerSummary): string {
  if (!('fired' in entry)) return `Tags: no reports from ${key}. Install the reporter: ${entry.hint}`;
  const failed = entry.fired.filter((t) => Object.keys(t.statuses).some((s) => s !== 'success'));
  const parts = [`${entry.fired.length} fired`];
  if (failed.length > 0) {
    const shown = failed.map((t) => `${tagLabel(t.id, t.name)}: ${Object.keys(t.statuses).filter((s) => s !== 'success').join('/')}`);
    parts.push(`${failed.length} failed (${tagList(shown)})`);
  }
  if (entry.notFired?.length) parts.push(`${entry.notFired.length} expected did not fire (${tagList(entry.notFired.map((t) => tagLabel(t.id, t.name)))})`);
  return `Tags ${key}: ${parts.join(', ')}`;
}

export function formatSummary(summary: Summary): string {
  const lines: string[] = [];
  if (summary.label !== undefined) lines.push(`Label: ${summary.label}`);
  if (summary.identityOut !== undefined) lines.push(`Identity file: ${summary.identityOut}`);
  const defaultsLine = formatDefaultsLine(summary.defaults);
  if (defaultsLine) lines.push(defaultsLine);
  if (summary.testPayment) {
    const { provider, host, testMode } = summary.testPayment;
    lines.push(`TEST PAYMENT: ${provider} on ${host} (test mode ${testMode === 'declared' ? 'declared' : 'on page'})`);
  }
  if (summary.canaries) lines.push(`Canaries: ${summary.canaries.filter((n) => n !== 'email' && n !== 'phone').join(', ')} on the start URL; identity email and phone`);
  lines.push(...serverContainerLines(summary));
  if (summary.readOnly) {
    const { blocked, answeredInPage } = summary.readOnly;
    lines.push(`Read-only: ${blocked} write${blocked === 1 ? '' : 's'} blocked, ${answeredInPage} answered in the page.`);
  }
  lines.push('Hits');
  const vendors = Object.entries(summary.hits);
  if (vendors.length === 0) lines.push('  none');
  for (const [vendor, events] of vendors) {
    lines.push(`  ${vendor}: ${Object.entries(events).map(([e, n]) => `${e} x${n}`).join(', ')}`);
  }
  if (summary.dataLayer) lines.push(dataLayerLine(summary.dataLayer));
  for (const [container, entry] of Object.entries(summary.tags ?? {})) lines.push(tagsLine(container, entry));
  lines.push('Consent epochs');
  for (const e of summary.epochs) {
    const label = e.label === 'withdrawn' && e.state ? `withdrawn, ${e.state}` : e.label;
    lines.push(`  ${label} (${e.endT === null ? 'to end' : formatDuration(e.endT - e.startT)})`);
  }
  lines.push('Flags');
  if (summary.flags.length === 0) lines.push('  none');
  lines.push(...formatFlags(summary.flags));
  if (summary.skippedFields?.length) {
    lines.push('Skipped fields');
    for (const step of new Set(summary.skippedFields.map((f) => f.step))) {
      lines.push(`  ${step}`);
      for (const f of summary.skippedFields) if (f.step === step) lines.push(`    SKIPPED FIELD ${f.selector} (not present)`);
    }
  }
  lines.push('Expectations');
  for (const r of summary.results) {
    lines.push(`  ${r.pass ? 'PASS' : r.severity === 'warn' ? 'WARN' : 'FAIL'} ${r.expectation}`);
    // The idle message already names the cause, so the generic hint above it would point elsewhere.
    if (r.note && !(r.note === 'noServerTagReports' && r.message?.startsWith(SERVER_CONTAINER_IDLE_MESSAGE))) lines.push(`       note: ${NOTE_TEXT[r.note]}`);
    const shown = r.pass ? (hasNotJudgedNote(r) ? r.message : undefined) : r.message;
    if (shown) lines.push(`       ${shown}`);
    if (r.evidence.length) {
      const shown = r.evidence.slice(0, EVIDENCE_CAP);
      const more = r.evidence.length - shown.length;
      lines.push(`       evidence: ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`);
    }
  }
  if (summary.baseline) {
    const b = summary.baseline;
    lines.push(`Baseline: ${b.drift ? 'drift' : 'no drift'} (${b.added} added, ${b.removed} removed${countChangeText(b.countChanges)})`);
    for (const w of foldRunPathWarnings(b.warnings)) lines.push(`  Warning: ${w}`);
    for (const c of markBlockedRemovals(b.changes, blockedVendorsOf(summary.flags))) lines.push(`  ${c}`);
  }
  const failed = summary.results.filter((r) => !passesGate(r)).length;
  const warned = summary.results.filter((r) => !r.pass && passesGate(r)).length + (summary.baseline ? foldRunPathWarnings(summary.baseline.warnings).length : 0);
  const warnings = warned > 0 ? ` with ${warned} warning${warned === 1 ? '' : 's'}` : '';
  if (failed === 0 && summary.baseline?.drift) lines.push(`Result: fail (baseline drift)${warnings}`);
  else lines.push(failed === 0 ? `Result: pass${warnings}` :`Result: fail (${failed} of ${summary.results.length})${warnings}`);
  lines.push(`Record: ${summary.path}`);
  return lines.join('\n');
}

function platformOf(flag: Summary['flags'][number]) {
  const url = parseUrl(/\s(\S+)$/.exec(flag.detail)?.[1]);
  const entry = url && platformHostFor({ url: url.href });
  return url && entry ? { url, entry } : undefined;
}

function platformHostLines(flags: Summary['flags']): string[] {
  const byPlatform = new Map<string, { requests: number; hosts: Set<string>; purposes: Map<string, number> }>();
  for (const f of flags) {
    if (f.kind !== 'platformHost') continue;
    const found = platformOf(f);
    if (!found) continue;
    const { url, entry } = found;
    const group = byPlatform.get(entry.platform) ?? { requests: 0, hosts: new Set(), purposes: new Map() };
    group.requests += 1;
    group.hosts.add(url.host);
    group.purposes.set(entry.purpose, (group.purposes.get(entry.purpose) ?? 0) + 1);
    byPlatform.set(entry.platform, group);
  }
  return [...byPlatform].map(([platform, { requests, hosts, purposes }]) => {
    const parts = PURPOSE_ORDER.filter((p) => purposes.has(p)).map((p) => `${p} ${purposes.get(p)}`);
    return `  platformHost: ${platform}, ${requests} ${requests === 1 ? 'request' : 'requests'} to ${hosts.size} ${hosts.size === 1 ? 'host' : 'hosts'} (${parts.join(', ')})`;
  });
}
