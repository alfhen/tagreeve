import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { readRun, type RunRecords } from '@tagreeve/core';
import { diffPushes, isConsentState, diffShapes, hitShape, kindChangeWarning, kindsMerged, PUSH_FRAME_KINDS, VALUE_CLASSES, pushGroups, type DiffKey, type PushGroup, type ShapeDiff, type ShapeKey, type ShapeMove } from '@tagreeve/expect';
import { PUBLISHED_VARIANT, VARIANT_NAME, type BaselineArgs } from './args.ts';
import { describePushDiff } from './diff.ts';
import { DEFAULT_BASELINES } from './defaults.ts';
import type { Io } from './run.ts';
import { STORE_NAME } from './stores.ts';
import type { BaselineSummary, OptionalMissing } from './summary.ts';

export const BASELINE_SCHEMA_VERSION = 1;

export interface BaselineFile {
  baselineSchemaVersion: number;
  scenario: string;
  /** The host of the site, without scheme, port or path. */
  site: string;
  byPage: boolean;
  keys: ShapeKey[];
  /** Masked push shapes: key paths, types and classes, no value. Absent in a file saved before 0.6.0-rc.2. */
  dataLayer?: PushGroup[];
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
const tupleSetId = (k: ShapeKey) =>
  JSON.stringify(k.tuples.map((t) => JSON.stringify([Object.entries(t.consent).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)), t.ids])).sort());

/**
 * One record gives the same file as before `--with`. With more, a key missing from any record is optional, its tuples are
 * the first record's that has it, and the push shapes are the first record's. `warnings` names each key whose tuples differ between records.
 */
export function buildBaseline(records: RunRecords, byPage: boolean, more: RunRecords[] = [], warnings: string[] = []): BaselineFile {
  let keys = hitShape(records, { byPage });
  if (more.length > 0) {
    const shapes = [keys, ...more.map((r) => hitShape(r, { byPage }))];
    const merged = new Map<string, ShapeKey>();
    for (const shape of shapes) {
      for (const k of shape) {
        const first = merged.get(shapeKeyId(k.key));
        if (first === undefined) merged.set(shapeKeyId(k.key), k);
        else if (tupleSetId(first) !== tupleSetId(k)) {
          const note = `Warning: the records differ in the consent tuples of ${keyLabel(k.key)}. The baseline holds those of the first record that has the key.`;
          if (!warnings.includes(note)) warnings.push(note);
        }
      }
    }
    const present = shapes.map((shape) => new Set(shape.map((k) => shapeKeyId(k.key))));
    keys = [...merged.values()]
      .map((k): ShapeKey => (present.every((p) => p.has(shapeKeyId(k.key))) ? k : { ...k, optional: true }))
      .sort((x, y) => (JSON.stringify(x.key) < JSON.stringify(y.key) ? -1 : 1));
  }
  return {
    baselineSchemaVersion: BASELINE_SCHEMA_VERSION,
    scenario: records.run.scenario,
    site: hostOf(records.run.site),
    byPage,
    keys,
    dataLayer: pushGroups(records),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function validKey(k: unknown): k is ShapeKey {
  if (!isRecord(k) || !isRecord(k.key) || !Array.isArray(k.tuples)) return false;
  const { epoch, vendor, event, page } = k.key;
  if (typeof epoch !== 'string' || typeof vendor !== 'string' || typeof event !== 'string') return false;
  if (page !== undefined && typeof page !== 'string') return false;
  if (k.optional !== undefined && typeof k.optional !== 'boolean') return false;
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
  if (json.dataLayer !== undefined && !(Array.isArray(json.dataLayer) && json.dataLayer.every(validPushGroup) && uniformKinds(json.dataLayer))) {
    throw new BaselineError(`${label} has an invalid dataLayer section`, 'invalid');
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
    : run.consentCell !== undefined && !isConsentState(run.consentCell) ? 'consent state'
    : undefined;
  if (bad) throw new BaselineError(`The ${bad} in this record cannot name a baseline file. Give the baseline path.`, 'usage');
  const plain = baselineFileName(run.scenario, run.store, run.variant);
  return run.consentCell === undefined ? plain : join('consent', run.consentCell, plain);
}

export function insideBaselines(path: string): boolean {
  const rel = relative(resolve(DEFAULT_BASELINES), resolve(path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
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
  const diff = diffShapes(unseen.length > 0 ? baseline.keys.filter((k) => !unseen.includes(k)) : baseline.keys, current, { epochOrder });
  warnings.push(...unseen.map((k) => `optional key not seen: ${keyLabel(k.key)}. This is not drift.`));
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
  return {
    drift: diff.drift,
    added: diff.added.length,
    removed: diff.removed.length,
    countChanges: diff.countChanges.length,
    warnings,
    changes: describeDiff(diff),
    ...(baseline.keys.some((k) => k.optional === true) && {
      optionalMissing: unseen.map((k): OptionalMissing => ({ vendor: k.key.vendor, event: k.key.event, epoch: k.key.epoch, ...(k.key.page !== undefined && { page: k.key.page }) })),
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

/** The cell a record belongs to. Records of one baseline must agree on all four. */
function cellOf(run: RunRecords['run']): string[] {
  return [scenarioName(run.scenario), run.store ?? '', run.variant ?? '', run.consentCell ?? ''];
}

export async function baselineCommand(args: BaselineArgs, io: Io): Promise<number> {
  const paths = [args.input, ...(args.with ?? [])];
  const all: RunRecords[] = [];
  for (const path of paths) all.push(await readRecord(path));
  const records = all[0]!;
  const cell = cellOf(records.run);
  for (const [i, other] of all.entries()) {
    if (i > 0 && cellOf(other.run).some((part, n) => part !== cell[n])) {
      throw new BaselineError(`${paths[i]} is not from the same scenario, store, variant and consent cell as ${args.input}. Save one baseline from records of one cell.`, 'usage');
    }
  }
  for (const [i, r] of all.entries()) {
    if (r.truncatedAtLine) io.stderr(`Warning: ${paths[i]} is truncated at line ${r.truncatedAtLine}. The baseline lacks the later records.\n`);
  }
  const blocked = all.flatMap((r) => r.flags.filter((f) => f.kind === 'vendorHostBlocked'));
  for (const f of blocked) io.stderr(`Warning: ${f.detail}\n`);
  if (blocked.length > 0) io.stderr('The baseline saves those hits as missing. Run again where the hosts are reachable before you save it.\n');
  const saveWarnings: string[] = [];
  const baseline = buildBaseline(records, args.byPage, all.slice(1), saveWarnings);
  for (const w of saveWarnings) io.stderr(`${w}\n`);
  let output = args.output;
  if (output === undefined) {
    try {
      output = join(DEFAULT_BASELINES, defaultBaselineName(records.run));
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
