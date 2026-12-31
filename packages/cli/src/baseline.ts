import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { readRun, type RunRecords } from '@tagreeve/core';
import { maskValuePath } from '@tagreeve/decoders';
import { diffPushes, isConsentState, diffShapes, hitShape, kindChangeWarning, kindsMerged, PUSH_FRAME_KINDS, REGION_NAME, REGION_NAME_HINT, VALUE_CLASSES, pushGroups, type DiffKey, type PushGroup, type ShapeDiff, type ShapeKey, type ShapeMove } from '@tagreeve/expect';
import { PUBLISHED_VARIANT, VARIANT_NAME, type BaselineArgs } from './args.ts';
import { describePushDiff } from './diff.ts';
import { DEFAULT_BASELINES } from './defaults.ts';
import type { Io } from './run.ts';
import { STORE_NAME } from './stores.ts';
import type { BaselineSummary, OptionalMissing } from './summary.ts';

export const BASELINE_SCHEMA_VERSION = 1;

/** A key a run may lack: set by `--with` when a record lacks it, or by hand. */
export interface BaselineKey extends ShapeKey {
  optional?: true;
}

export interface BaselineFile {
  baselineSchemaVersion: number;
  scenario: string;
  /** The host of the site, without scheme, port or path. */
  site: string;
  /** The preset name of the region the records came from. Absent for a file saved without a region. */
  region?: string;
  byPage: boolean;
  keys: BaselineKey[];
  /** Masked push shapes: key paths, types and classes, no value. Absent in a file saved before 0.6.0-rc.2. */
  dataLayer?: PushGroup[];
  /** The Google destination loads the server container asked for, when every record ran a container and all agree. Absent in a file saved without the count. */
  serverContainer?: { destination: number };
}

export type BaselineErrorCode = 'missing' | 'unreadable' | 'invalid' | 'usage';

export class BaselineError extends Error {
  constructor(message: string, readonly code: BaselineErrorCode) {
    super(message);
  }
}

function hostOf(site: string): string {
  try {
    return new URL(site).hostname;
  } catch {
    return '';
  }
}

const shapeKeyId = (k: DiffKey) => JSON.stringify([k.epoch, k.vendor, k.event, k.page ?? null]);
const groupKeyId = (k: DiffKey) => JSON.stringify([k.vendor, k.event, k.page ?? null]);
const tupleSetId = (k: ShapeKey) =>
  JSON.stringify(k.tuples.map((t) => JSON.stringify([Object.entries(t.consent).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)), t.ids])).sort());

/** A page in a note or a note's JSON: no query, no fragment and no value-like segment, whatever the stored key holds. */
function safePage(page: string): string {
  const path = page.split(/[?#]/, 1)[0]!;
  return maskValuePath(path, '*');
}

function safeKeyLabel(key: DiffKey): string {
  return keyLabel(key.page === undefined ? key : { ...key, page: safePage(key.page) });
}

/** Folds the key shapes of the records one at a time, so no record stays in memory. A key absent from any record is optional. */
export class ShapeMerge {
  private records = 1;
  private readonly keys = new Map<string, { key: ShapeKey; seen: number }>();

  constructor(first: ShapeKey[]) {
    for (const key of first) this.keys.set(shapeKeyId(key.key), { key, seen: 1 });
  }

  /** Adds a record's shape. `warnings` gets one line for each key whose tuples differ from those held. */
  add(shape: ShapeKey[], warnings: string[]): void {
    this.records += 1;
    for (const k of shape) {
      const held = this.keys.get(shapeKeyId(k.key));
      if (held === undefined) {
        this.keys.set(shapeKeyId(k.key), { key: k, seen: 1 });
        continue;
      }
      held.seen += 1;
      if (tupleSetId(held.key) !== tupleSetId(k)) {
        const note = `Warning: the records differ in the consent tuples of ${safeKeyLabel(k.key)}. The baseline holds those of the first record that has the key. When the hit races a consent step, waiting for the matching browser hit before that step keeps the tuple stable.`;
        if (!warnings.includes(note)) warnings.push(note);
      }
    }
  }

  result(): BaselineKey[] {
    return [...this.keys.values()]
      .map(({ key, seen }): BaselineKey => (seen < this.records ? { ...key, optional: true } : key))
      .sort((x, y) => (JSON.stringify(x.key) < JSON.stringify(y.key) ? -1 : 1));
  }
}

/** One record gives the same file as before `--with`. With a merge of more, a key missing from any record is optional, its tuples are the first record's that has it, and the push shapes are the first record's. */
export function buildBaseline(records: RunRecords, byPage: boolean, merge?: ShapeMerge, destination?: number): BaselineFile {
  const keys: BaselineKey[] = merge === undefined ? hitShape(records, { byPage }) : merge.result();
  return {
    baselineSchemaVersion: BASELINE_SCHEMA_VERSION,
    scenario: records.run.scenario,
    site: hostOf(records.run.site),
    ...(records.run.region && { region: records.run.region.name }),
    byPage,
    keys,
    dataLayer: pushGroups(records),
    ...(destination !== undefined && { serverContainer: { destination } }),
  };
}

/** The destination loads the server container asked Google for, or undefined for a record whose container did not run. */
export function destinationLoadsOf(run: RunRecords['run']): number | undefined {
  const container = run.serverContainer;
  return container && container.error === undefined ? container.passThrough.destination : undefined;
}

/** The count a baseline keeps, and the warning when the records cannot give one. A set of records that ran no container gives neither. */
export function agreedDestination(counts: readonly (number | undefined)[]): { destination?: number; warning?: string } {
  if (counts.every((c) => c === undefined)) return {};
  const ran = counts.filter((c): c is number => c !== undefined);
  const distinct = [...new Set(ran)].sort((x, y) => x - y);
  if (ran.length === counts.length && distinct.length === 1) return { destination: distinct[0]! };
  if (distinct.length > 1) return { warning: `The records differ in the server container's destination loads (${distinct.join(', ')}); the baseline keeps none.` };
  return { warning: 'Not every record ran a server container; the baseline keeps no destination count.' };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function validKey(k: unknown): k is BaselineKey {
  if (!isRecord(k) || !isRecord(k.key) || !Array.isArray(k.tuples)) return false;
  const { epoch, vendor, event, page } = k.key;
  if (typeof epoch !== 'string' || typeof vendor !== 'string' || typeof event !== 'string') return false;
  if (page !== undefined && typeof page !== 'string') return false;
  if (k.optional !== undefined && k.optional !== true) return false;
  return k.tuples.every(
    (t) =>
      isRecord(t) &&
      isRecord(t.consent) &&
      Object.values(t.consent).every((v) => typeof v === 'string') &&
      isStringArray(t.ids) &&
      Number.isInteger(t.count) &&
      (t.count as number) >= 1,
  );
}

function validPushGroup(g: unknown): g is PushGroup {
  return (
    isRecord(g) &&
    typeof g.epoch === 'string' &&
    typeof g.event === 'string' &&
    (g.kind === undefined || g.kind === 'gtag' || g.kind === 'object') &&
    typeof g.frame === 'string' &&
    (PUSH_FRAME_KINDS as readonly string[]).includes(g.frame) &&
    Array.isArray(g.paths) &&
    g.paths.every((p) => isRecord(p) && typeof p.path === 'string' && isStringArray(p.types) && (p.classes === undefined || (isStringArray(p.classes) && p.classes.every((c) => (VALUE_CLASSES as readonly string[]).includes(c)))))
  );
}

/** A file saved by 0.6.0-rc.2 has no kind on any group. Only a hand edit mixes the two. */
function uniformKinds(groups: PushGroup[]): boolean {
  return groups.every((g) => (g.kind === undefined) === (groups[0]!.kind === undefined));
}

/** The messages never quote the file, which a user may have edited by hand. */
export function parseBaseline(text: string, label: string): BaselineFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BaselineError(`${label} is not valid JSON`, 'invalid');
  }
  if (!isRecord(json) || json.baselineSchemaVersion === undefined) throw new BaselineError(`${label} is not a baseline file`, 'invalid');
  if (json.baselineSchemaVersion !== BASELINE_SCHEMA_VERSION) {
    const found = typeof json.baselineSchemaVersion === 'number' ? json.baselineSchemaVersion : '?';
    throw new BaselineError(`${label} has baselineSchemaVersion ${found}, and this Tagreeve reads ${BASELINE_SCHEMA_VERSION}`, 'invalid');
  }
  if (typeof json.scenario !== 'string' || typeof json.site !== 'string' || typeof json.byPage !== 'boolean' || !Array.isArray(json.keys) || !json.keys.every(validKey)) {
    throw new BaselineError(`${label} is not a valid baseline file`, 'invalid');
  }
  if (json.region !== undefined && !(typeof json.region === 'string' && REGION_NAME.test(json.region))) {
    throw new BaselineError(`${label} is not a valid baseline file`, 'invalid');
  }
  if (json.dataLayer !== undefined && !(Array.isArray(json.dataLayer) && json.dataLayer.every(validPushGroup) && uniformKinds(json.dataLayer))) {
    throw new BaselineError(`${label} has an invalid dataLayer section`, 'invalid');
  }
  const container = json.serverContainer;
  if (container !== undefined && !(isRecord(container) && Number.isInteger(container.destination) && (container.destination as number) >= 0)) {
    throw new BaselineError(`${label} has an invalid serverContainer section`, 'invalid');
  }
  return json as unknown as BaselineFile;
}

const errnoCode = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error';

export async function readBaseline(path: string): Promise<BaselineFile> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const code = errnoCode(error);
    throw new BaselineError(`Cannot read ${path}: ${code}`, code === 'ENOENT' ? 'missing' : 'unreadable');
  }
  return parseBaseline(text, path);
}

function keyLabel(key: DiffKey): string {
  const page = key.page === undefined ? '' : `, page ${key.page || '(none)'}`;
  return `${key.vendor} ${key.event || '(no event)'} [epoch ${key.epoch}${page}]`;
}

function tupleLabel(t: { consent: Record<string, string>; ids: string[] }): string {
  const consent = Object.entries(t.consent).map(([k, v]) => `${k}=${v || '-'}`).join(' ');
  return `${consent}; ids: ${t.ids.length ? t.ids.join(', ') : 'none'}`;
}

export function describeDiff(diff: ShapeDiff): string[] {
  const lines: string[] = [];
  for (const c of diff.added) lines.push(c.wholeKey ? `added ${keyLabel(c.key)}: ${tupleLabel(c)}` : `added tuple ${keyLabel(c.key)}: ${tupleLabel(c)}`);
  for (const c of diff.removed) lines.push(c.wholeKey ? `removed ${keyLabel(c.key)}: ${tupleLabel(c)}` : `removed tuple ${keyLabel(c.key)}: ${tupleLabel(c)}`);
  for (const c of diff.countChanges) lines.push(`count ${keyLabel(c.key)}: ${tupleLabel(c)}: ${c.a} -> ${c.b} (not drift)`);
  return lines;
}

function describeMove(m: ShapeMove): string {
  const page = m.page === undefined ? '' : ` on page ${m.page || '(none)'}`;
  const hits = m.count > 1 ? ` (${m.count} hits)` : '';
  const early = m.to === 'undecided' ? ' The hit now fires before the consent answer.' : '';
  return `moved ${m.vendor} ${m.event || '(no event)'} from ${m.from} to ${m.to}${page}${hits}. This is not drift.${early}`;
}

export const scenarioName = (name: string) => name.replace(/\.ya?ml$/, '');

/** `<scenario>[.<store>][.<variant>].json`. The variant is left out for `published`, so `run` and a published-only suite share a name. */
export function baselineFileName(scenario: string, store?: string, variant?: string): string {
  return [scenarioName(scenario), store, variant === PUBLISHED_VARIANT ? undefined : variant].filter(Boolean).join('.') + '.json';
}

/** Where a regional baseline lives under the baselines folder. A plain file name never starts with this folder, so a region cannot hide a plain file. */
export const REGION_FOLDER = 'region';

/** The name of a baseline file as `run` and `baseline save` find it: regional records go to `region/<name>/`. */
export function regionalBaselineName(plain: string, region: string | undefined): string {
  return region === undefined ? plain : join(REGION_FOLDER, region, plain);
}

const regionLabel = (region: string | undefined) => (region === undefined ? 'no region' : `region ${region}`);

/** The refusal for a baseline of one region given to a run of another, or undefined. It runs before a browser starts. */
export function checkBaselineRegion(baseline: BaselineFile, runRegion: string | undefined, path: string): string | undefined {
  if (baseline.region === runRegion) return undefined;
  return `${path} is a baseline for ${regionLabel(baseline.region)}, and this run is for ${regionLabel(runRegion)}. Use the baseline of the run's region, or run with the same --region.`;
}

export function defaultBaselineName(run: RunRecords['run']): string {
  if (run.variant !== undefined && (run.recordSchemaVersion ?? 0) < 4) {
    throw new BaselineError('This record is from a suite and was made before record schema version 4, so it does not name its store. Give the baseline path.', 'usage');
  }
  const unsafe = (part: string) => /[/\\\0]/.test(part) || part.includes('..') || part.startsWith('.');
  const name = scenarioName(run.scenario);
  const bad =
    !name || unsafe(name) ? 'scenario'
    : unsafe(run.store ?? '') || (run.store !== undefined && !STORE_NAME.test(run.store)) ? 'store'
    : unsafe(run.variant ?? '') || (run.variant !== undefined && !VARIANT_NAME.test(run.variant)) ? 'variant'
    : run.region !== undefined && (unsafe(run.region.name) || !REGION_NAME.test(run.region.name)) ? 'region'
    : run.consentCell !== undefined && !isConsentState(run.consentCell) ? 'consent state'
    : undefined;
  if (bad) throw new BaselineError(`The ${bad} in this record cannot name a baseline file. Give the baseline path.`, 'usage');
  const plain = baselineFileName(run.scenario, run.store, run.variant);
  return regionalBaselineName(run.consentCell === undefined ? plain : join('consent', run.consentCell, plain), run.region?.name);
}

export function insideBaselines(path: string): boolean {
  const rel = relative(resolve(DEFAULT_BASELINES), resolve(path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/** The lines of the optional groups are new output, so their pages are made safe. A strict baseline's lines stay as they were. */
function safePages(diff: ShapeDiff): ShapeDiff {
  const safe = <T extends { key: DiffKey }>(c: T): T => (c.key.page === undefined ? c : { ...c, key: { ...c.key, page: safePage(c.key.page) } });
  return { ...diff, added: diff.added.map(safe), removed: diff.removed.map(safe), countChanges: diff.countChanges.map(safe), gcdLetters: diff.gcdLetters.map(safe) };
}

/**
 * A strict baseline compares as always, with moves across one consent answer. A key that shares vendor, event and page
 * with an optional one is compared without moves: a key that moved into or out of an optional key's epochs is drift.
 */
function diffWithOptional(keys: BaselineKey[], unseen: BaselineKey[], current: ShapeKey[], epochOrder: string[]): ShapeDiff {
  if (!keys.some((k) => k.optional === true)) return diffShapes(keys, current, { epochOrder });
  const loose = new Set(keys.filter((k) => k.optional === true).map((k) => groupKeyId(k.key)));
  const kept = keys.filter((k) => !unseen.includes(k));
  const strict = diffShapes(kept.filter((k) => !loose.has(groupKeyId(k.key))), current.filter((k) => !loose.has(groupKeyId(k.key))), { epochOrder });
  const rest = safePages(diffShapes(kept.filter((k) => loose.has(groupKeyId(k.key))), current.filter((k) => loose.has(groupKeyId(k.key)))));
  return {
    added: [...strict.added, ...rest.added],
    removed: [...strict.removed, ...rest.removed],
    countChanges: [...strict.countChanges, ...rest.countChanges],
    gcdLetters: [...strict.gcdLetters, ...rest.gcdLetters],
    moved: [...strict.moved, ...rest.moved],
    drift: strict.drift || rest.drift,
  };
}

/** The baseline decides `byPage`, so the new run is shaped the way the file was. A different scenario or site is a warning, not an error. */
export function compareBaseline(baseline: BaselineFile, records: RunRecords): BaselineSummary {
  const warnings: string[] = [];
  if (scenarioName(baseline.scenario) !== scenarioName(records.run.scenario)) {
    warnings.push(`The baseline is from scenario ${baseline.scenario}, and this run is ${records.run.scenario}.`);
  }
  const host = hostOf(records.run.site);
  if (baseline.site !== host) warnings.push(`The baseline is from site ${baseline.site || '(none)'}, and this run is ${host || '(none)'}.`);
  const epochOrder = [...records.consentEpochs].sort((x, y) => x.startT - y.startT).map((e) => e.label);
  const current = hitShape(records, { byPage: baseline.byPage });
  const seen = new Set(current.map((k) => shapeKeyId(k.key)));
  const unseen = baseline.keys.filter((k) => k.optional === true && !seen.has(shapeKeyId(k.key)));
  const diff = diffWithOptional(baseline.keys, unseen, current, epochOrder);
  warnings.push(...unseen.map((k) => `optional key not seen: ${safeKeyLabel(k.key)}. This is not drift.`));
  warnings.push(...diff.moved.map(describeMove));
  warnings.push(...diff.gcdLetters.map((g) => `gcd letters changed for ${keyLabel(g.key)}: ${g.a} -> ${g.b} (same consent state). This is not drift.`));
  if (baseline.dataLayer === undefined) {
    warnings.push('dataLayer pushes not compared: the baseline has no push shapes (saved before 0.6.0-rc.2). Save it again to compare them.');
  } else {
    const currentPushes = pushGroups(records);
    const missingClasses = baseline.dataLayer.some((g) => g.paths.some((p) => p.types.includes('string') && p.classes === undefined));
    const pushes = diffPushes(baseline.dataLayer, currentPushes, { epochOrder });
    if (missingClasses) warnings.push('dataLayer value classes not compared: the baseline was saved before 0.14.0. Save it again to compare them.');
    warnings.push(...describePushDiff(pushes).map((line) => `dataLayer ${line}`));
    warnings.push(...pushes.kindChanged.map((k) => `dataLayer ${kindChangeWarning(k)}`));
    if (kindsMerged(baseline.dataLayer, currentPushes)) {
      warnings.push('dataLayer push kinds not compared: the baseline was saved by 0.6.0-rc.2. Save it again to compare them.');
    }
  }
  const destination = baseline.serverContainer?.destination;
  const ran = destinationLoadsOf(records.run);
  const fewer = destination !== undefined && ran !== undefined && ran < destination;
  if (fewer) warnings.push(`The server container asked Google for ${ran} destination${ran === 1 ? '' : 's'}; the baseline's records asked for ${destination}.`);
  return {
    drift: diff.drift,
    added: diff.added.length,
    removed: diff.removed.length,
    countChanges: diff.countChanges.length,
    warnings,
    changes: describeDiff(diff),
    ...(fewer && { serverContainer: { destination: { run: ran, baseline: destination } } }),
    ...(baseline.keys.some((k) => k.optional === true) && {
      optionalMissing: unseen.map((k): OptionalMissing => ({ vendor: k.key.vendor, event: k.key.event, epoch: k.key.epoch, ...(k.key.page !== undefined && { page: safePage(k.key.page) }) })),
    }),
  };
}

async function readRecord(path: string): Promise<RunRecords> {
  try {
    return await readRun(path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.includes(path) ? message : `Cannot read ${path}: ${message}`);
  }
}

/** The cell a record belongs to. Records of one baseline must agree on all of it. A run without a store name is told apart by its site. */
function cellOf(run: RunRecords['run']): string[] {
  return [scenarioName(run.scenario), run.store ?? `site:${hostOf(run.site)}`, run.variant ?? '', run.consentCell ?? '', run.region?.name ?? ''];
}

export async function baselineCommand(args: BaselineArgs, io: Io): Promise<number> {
  const paths = [args.input, ...(args.with ?? [])];
  const blocked: string[] = [];
  let records: RunRecords | undefined;
  let cell: string[] = [];
  let merge: ShapeMerge | undefined;
  const saveWarnings: string[] = [];
  const destinations: (number | undefined)[] = [];
  for (const [i, path] of paths.entries()) {
    const read = await readRecord(path);
    if (read.run.region !== undefined && !REGION_NAME.test(read.run.region.name)) {
      throw new BaselineError(`${path} is from a region whose name is not a region name (${REGION_NAME_HINT}). A baseline cannot hold it.`, 'usage');
    }
    if (read.run.mutatedPushes !== undefined) {
      throw new BaselineError(`${path} is from a run with a mutatePushes step, which can change what the page pushes, also when it changed no push. A baseline saved from it could hold changed pushes. Save the baseline from a run without the step.`, 'usage');
    }
    destinations.push(destinationLoadsOf(read.run));
    if (i === 0) {
      records = read;
      cell = cellOf(read.run);
    } else {
      merge ??= new ShapeMerge(hitShape(records!, { byPage: args.byPage }));
      const here = cellOf(read.run);
      if (here.slice(0, 4).every((part, n) => part === cell[n]) && here[4] !== cell[4]) {
        throw new BaselineError(`${path} is from ${regionLabel(read.run.region?.name)}, and ${args.input} is from ${regionLabel(records!.run.region?.name)}. Save one baseline from records of one region.`, 'usage');
      }
      if (here.some((part, n) => part !== cell[n])) {
        throw new BaselineError(`${path} is not from the same scenario, store, variant and consent cell as ${args.input}. Save one baseline from records of one cell.`, 'usage');
      }
      merge.add(hitShape(read, { byPage: args.byPage }), saveWarnings);
    }
    if (read.truncatedAtLine) io.stderr(`Warning: ${path} is truncated at line ${read.truncatedAtLine}. The baseline lacks the later records.\n`);
    blocked.push(...read.flags.filter((f) => f.kind === 'vendorHostBlocked').map((f) => f.detail));
  }
  for (const detail of blocked) io.stderr(`Warning: ${detail}\n`);
  if (blocked.length > 0) io.stderr('The baseline saves those hits as missing. Run again where the hosts are reachable before you save it.\n');
  const agreed = agreedDestination(destinations);
  if (agreed.warning) saveWarnings.push(agreed.warning);
  const baseline = buildBaseline(records!, args.byPage, merge, agreed.destination);
  for (const w of saveWarnings) io.stderr(`${w}\n`);
  let output = args.output;
  if (output === undefined) {
    try {
      output = join(DEFAULT_BASELINES, defaultBaselineName(records!.run));
    } catch (error) {
      if (error instanceof BaselineError) throw new BaselineError(`${args.input}: ${error.message}`, error.code);
      throw error;
    }
    if (!insideBaselines(output)) throw new BaselineError(`${args.input}: the baseline path leaves tagreeve/baselines. Give the baseline path.`, 'usage');
  }
  const shown = args.output ?? output;
  try {
    await mkdir(dirname(output), { recursive: true });
  } catch (error) {
    throw new BaselineError(`Cannot make the folder for ${shown}: ${errnoCode(error)}`, 'usage');
  }
  try {
    await writeFile(output, `${JSON.stringify(baseline, null, 2)}\n`);
  } catch (error) {
    throw new BaselineError(`Cannot write ${shown}: ${errnoCode(error)}`, 'usage');
  }
  const hits = baseline.keys.reduce((n, k) => n + k.tuples.reduce((m, t) => m + t.count, 0), 0);
  const optional = baseline.keys.filter((k) => k.optional).length;
  io.stdout(`Baseline ${output}: ${baseline.keys.length} keys, ${hits} hits${optional > 0 ? `, ${optional} optional` : ''}\n`);
  return 0;
}
