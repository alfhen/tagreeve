import type { RunRecords } from '@tagreeve/core';
import { diffRuns, type DiffResult, type EventMap } from '@tagreeve/expect';
import { realpath, stat } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import { describePushDiff, formatDiff } from './diff.ts';
import type { Io } from './run.ts';
import { readRun } from '@tagreeve/core';
import { loadManifest, resolveSuiteDir } from './report/suite.ts';
import type { SuiteCell, SuiteManifest } from './suite.ts';

export type Outcome = 'pass' | 'fail' | 'warn' | 'absent';

export interface ResultChange {
  expectation: string;
  a: Outcome;
  b: Outcome;
}

export interface CellKey {
  scenario: string;
  variant: string;
  labels: Record<string, string>;
}

export interface SuiteDiffCell extends CellKey {
  status: { a: string; b: string };
  results: ResultChange[];
  /** The `diff --json` result of the two records. Null when a side has no record. */
  diff: DiffResult | null;
}

export interface SuiteDiffResult {
  a: string;
  b: string;
  cells: SuiteDiffCell[];
  onlyA: CellKey[];
  onlyB: CellKey[];
}

export interface SuiteDiffOptions {
  byPage: boolean;
  acrossFrames: boolean;
  eventMap?: EventMap;
  allFlags: boolean;
}

export interface LoadedSuite {
  manifest: SuiteManifest;
  /** By cell, never by a store and consent key: two cells that differ in another label hold two records. */
  records: ReadonlyMap<SuiteCell, RunRecords | undefined>;
  dir: string;
}

const sortedLabels = (labels: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(labels).sort(([x], [y]) => (x < y ? -1 : 1)));

/** Pairs cells by scenario, variant and every label, so a store or consent state never pairs with another. */
export const cellId = (cell: CellKey): string => JSON.stringify([cell.scenario, cell.variant, Object.entries(sortedLabels(cell.labels))]);

const keyOf = (cell: SuiteCell): CellKey => ({ scenario: cell.scenario, variant: cell.variant, labels: sortedLabels(cell.labels) });

/** A failed result of severity `warn` reads `warn`. A name a record holds twice keeps one entry per result, in record order. */
function outcomes(records: RunRecords): Map<string, Outcome[]> {
  const out = new Map<string, Outcome[]>();
  for (const r of records.results) {
    const list = out.get(r.expectation) ?? [];
    list.push(r.pass ? 'pass' : r.severity === 'warn' ? 'warn' : 'fail');
    out.set(r.expectation, list);
  }
  return out;
}

function resultChanges(a: RunRecords, b: RunRecords): ResultChange[] {
  const left = outcomes(a);
  const right = outcomes(b);
  return [...new Set([...left.keys(), ...right.keys()])].sort().flatMap((expectation) => {
    const [x, y] = [left.get(expectation) ?? [], right.get(expectation) ?? []];
    return Array.from({ length: Math.max(x.length, y.length) }, (_, i): ResultChange => ({ expectation, a: x[i] ?? 'absent', b: y[i] ?? 'absent' })).filter((c) => c.a !== c.b);
  });
}

/** True when `formatDiff` would print more than "No differences." */
export function diffDiffers(result: DiffResult, allFlags: boolean): boolean {
  const flags = allFlags ? result.flags : result.flags.filter((f) => !f.allowed);
  return result.added.length > 0 || result.removed.length > 0 || result.changed.length > 0 || result.countMismatches.length > 0 || flags.length > 0 || (result.dataLayer !== undefined && (describePushDiff(result.dataLayer).length > 0 || result.dataLayer.kindChanged.length > 0));
}

export function cellChanged(cell: SuiteDiffCell, allFlags: boolean): boolean {
  return cell.status.a !== cell.status.b || cell.results.length > 0 || (cell.diff !== null && diffDiffers(cell.diff, allFlags));
}

export function diffSuites(a: LoadedSuite, b: LoadedSuite, options: SuiteDiffOptions, names: { a: string; b: string } = { a: a.dir, b: b.dir }): SuiteDiffResult {
  const inB = new Map(b.manifest.cells.map((c) => [cellId(c), c]));
  for (const [suite, ids] of [[a, new Set<string>()], [b, new Set<string>()]] as const) {
    for (const c of suite.manifest.cells) {
      const id = cellId(c);
      if (ids.has(id)) throw new Error(`${join(suite.dir, 'suite.json')} lists the cell ${cellHeading(c)} twice`);
      ids.add(id);
    }
  }
  const seen = new Set<string>();
  const cells: SuiteDiffCell[] = [];
  const onlyA: CellKey[] = [];
  for (const left of a.manifest.cells) {
    const id = cellId(left);
    const right = inB.get(id);
    if (!right) {
      onlyA.push(keyOf(left));
      continue;
    }
    seen.add(id);
    const recA = a.records.get(left);
    const recB = b.records.get(right);
    let diff: DiffResult | null = null;
    if (recA && recB) {
      diff = diffRuns(recA, recB, { byPage: options.byPage, acrossFrames: options.acrossFrames, eventMap: options.eventMap });
      for (const [suite, cell, run] of [[a, left, recA], [b, right, recB]] as const) {
        if (run.truncatedAtLine) diff.warnings.push(`${join(suite.dir, cell.record ?? '')}: truncated at line ${run.truncatedAtLine}; later records are missing from the diff`);
      }
    }
    cells.push({ ...keyOf(left), status: { a: left.status, b: right.status }, results: recA && recB ? resultChanges(recA, recB) : [], diff });
  }
  const onlyB = b.manifest.cells.filter((c) => !seen.has(cellId(c))).map(keyOf);
  return { a: names.a, b: names.b, cells, onlyA, onlyB };
}

const cellHeading = (cell: CellKey): string => {
  const labels = Object.entries(cell.labels).map(([k, v]) => `${k} ${v}`);
  return `${cell.scenario} (${[cell.variant, ...labels].join(', ')})`;
};

const bodyOf = (cell: SuiteDiffCell, result: SuiteDiffResult, allFlags: boolean): string[] => {
  if (cell.diff === null) return [];
  const [, ...body] = formatDiff(cell.diff, result.a, result.b, { allFlags }).trimEnd().split('\n');
  return body;
};

export function formatSuiteDiff(result: SuiteDiffResult, allFlags: boolean): string {
  const out = [`Diff ${result.a} -> ${result.b}`];
  let changed = 0;
  const notes: string[] = [];
  for (const cell of result.cells) {
    const body = bodyOf(cell, result, allFlags);
    if (!cellChanged(cell, allFlags)) {
      // A warning or the hidden-flag line is no change, but it must not vanish with the unchanged cell.
      const extra = body.filter((line) => line !== '' && line !== 'No differences.');
      if (extra.length > 0) notes.push(`  ${cellHeading(cell)}`, ...extra.map((line) => `    ${line}`));
      continue;
    }
    changed++;
    out.push('', cellHeading(cell));
    out.push(cell.status.a === cell.status.b ? `  status: ${cell.status.a}` : `  status: ${cell.status.a} -> ${cell.status.b}`);
    if (cell.diff === null) out.push('  no record on one side, so only the status is compared');
    for (const r of cell.results) out.push(`  ${r.expectation}: ${r.a} -> ${r.b}`);
    for (const line of body) out.push(line === '' ? '' : `  ${line}`);
  }
  for (const [label, cells] of [['Only in a', result.onlyA], ['Only in b', result.onlyB]] as const) {
    if (cells.length === 0) continue;
    out.push('', `${label}:`);
    for (const cell of cells) out.push(`  ${cellHeading(cell)}`);
  }
  if (notes.length > 0) out.push('', 'Notes on cells that did not change:', ...notes);
  const unchanged = result.cells.length - changed;
  out.push('', `${changed} cell${changed === 1 ? '' : 's'} changed, ${unchanged} not changed, ${result.onlyA.length + result.onlyB.length} on one side only`);
  return `${out.join('\n')}\n`;
}

/** Unlike `report`, a record that is named but cannot be read, or that is not a file inside the suite folder, is an error. */
export async function loadSuiteForDiff(path: string, io: Io): Promise<LoadedSuite> {
  const dir = await resolveSuiteDir(path, io.stderr);
  const manifest = await loadManifest(dir);
  const root = await realpath(dir);
  const records = new Map<SuiteCell, RunRecords | undefined>();
  for (const cell of manifest.cells) {
    if (cell.record === undefined) {
      records.set(cell, undefined);
      continue;
    }
    const outside = () => new Error(`${join(dir, 'suite.json')} names a record outside its folder: ${JSON.stringify(cell.record)}`);
    if (typeof cell.record !== 'string' || cell.record === '' || cell.record === '.' || cell.record !== basename(cell.record) || cell.record === '..') throw outside();
    const file = join(dir, cell.record);
    const real = await realpath(file).catch(() => undefined);
    if (real === undefined) throw new Error(`Cannot read the record ${file}`);
    if (!real.startsWith(`${root}${sep}`)) throw outside();
    if (!(await stat(real)).isFile()) throw new Error(`The record ${file} is not a file`);
    // Read the path that was checked, never the original, so a link swapped in after the check is not followed.
    const run = await readRun(real).catch((error: unknown) => {
      throw new Error(`Cannot read the record ${file}: ${error instanceof Error ? error.message : String(error)}`);
    });
    const consent = cell.labels.consent;
    if (consent === undefined && run.run.consentCell !== undefined) {
      throw new Error(`The record ${file} is for consent state ${run.run.consentCell}, but its cell has no consent label`);
    }
    if (consent !== undefined && run.run.consentCell !== consent) {
      throw new Error(`The record ${file} ${run.run.consentCell === undefined ? 'names no consent state' : `is for consent state ${run.run.consentCell}`}, but its cell is consent ${consent}`);
    }
    records.set(cell, run);
  }
  return { manifest, records, dir };
}

export async function suiteDiffCommand(args: { a: string; b: string; json: boolean; allFlags: boolean; byPage: boolean; acrossFrames: boolean }, eventMap: () => Promise<EventMap | undefined>, io: Io): Promise<number> {
  const a = await loadSuiteForDiff(args.a, io);
  const b = await loadSuiteForDiff(args.b, io);
  const result = diffSuites(a, b, { ...args, eventMap: await eventMap() }, { a: args.a, b: args.b });
  io.stdout(args.json ? `${JSON.stringify(result, null, 2)}\n` : formatSuiteDiff(result, args.allFlags));
  return 0;
}
