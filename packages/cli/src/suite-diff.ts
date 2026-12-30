import type { RunRecords } from '@tagreeve/core';
import { diffRuns, type DiffResult, type EventMap } from '@tagreeve/expect';
import { basename, join } from 'node:path';
import { describePushDiff, formatDiff } from './diff.ts';
import type { Io } from './run.ts';
import { loadSuite, recordKey, resolveSuiteDir, type SuiteRecords } from './report/suite.ts';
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
  records: SuiteRecords;
  dir: string;
}

const sortedLabels = (labels: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(labels).sort(([x], [y]) => (x < y ? -1 : 1)));

/** Pairs cells by scenario, variant and every label, so a store or consent state never pairs with another. */
export const cellId = (cell: CellKey): string => JSON.stringify([cell.scenario, cell.variant, Object.entries(sortedLabels(cell.labels))]);

const keyOf = (cell: SuiteCell): CellKey => ({ scenario: cell.scenario, variant: cell.variant, labels: sortedLabels(cell.labels) });

function recordOf(suite: LoadedSuite, cell: SuiteCell): RunRecords | undefined {
  return suite.records.get(recordKey(cell.scenario, cell.variant, cell.labels.store, cell.labels.consent));
}

/** The worst outcome per expectation name. A failed result of severity `warn` reads `warn`. */
function outcomes(records: RunRecords): Map<string, Outcome> {
  const rank: Record<Outcome, number> = { absent: -1, pass: 0, warn: 1, fail: 2 };
  const out = new Map<string, Outcome>();
  for (const r of records.results) {
    const outcome: Outcome = r.pass ? 'pass' : r.severity === 'warn' ? 'warn' : 'fail';
    const before = out.get(r.expectation);
    if (before === undefined || rank[outcome] > rank[before]) out.set(r.expectation, outcome);
  }
  return out;
}

function resultChanges(a: RunRecords, b: RunRecords): ResultChange[] {
  const left = outcomes(a);
  const right = outcomes(b);
  return [...new Set([...left.keys(), ...right.keys()])]
    .sort()
    .map((expectation) => ({ expectation, a: left.get(expectation) ?? 'absent', b: right.get(expectation) ?? 'absent' }) satisfies ResultChange)
    .filter((c) => c.a !== c.b);
}

/** True when `formatDiff` would print more than "No differences." */
export function diffDiffers(result: DiffResult, allFlags: boolean): boolean {
  const flags = allFlags ? result.flags : result.flags.filter((f) => !f.allowed);
  return result.added.length > 0 || result.removed.length > 0 || result.changed.length > 0 || result.countMismatches.length > 0 || flags.length > 0 || (result.dataLayer !== undefined && describePushDiff(result.dataLayer).length > 0);
}

export function cellChanged(cell: SuiteDiffCell, allFlags: boolean): boolean {
  return cell.status.a !== cell.status.b || cell.results.length > 0 || (cell.diff !== null && diffDiffers(cell.diff, allFlags));
}

export function diffSuites(a: LoadedSuite, b: LoadedSuite, options: SuiteDiffOptions, names: { a: string; b: string } = { a: a.dir, b: b.dir }): SuiteDiffResult {
  const inB = new Map(b.manifest.cells.map((c) => [cellId(c), c]));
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
    const recA = recordOf(a, left);
    const recB = recordOf(b, right);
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

export function formatSuiteDiff(result: SuiteDiffResult, allFlags: boolean): string {
  const out = [`Diff ${result.a} -> ${result.b}`];
  let changed = 0;
  for (const cell of result.cells) {
    if (!cellChanged(cell, allFlags)) continue;
    changed++;
    out.push('', cellHeading(cell));
    out.push(cell.status.a === cell.status.b ? `  status: ${cell.status.a}` : `  status: ${cell.status.a} -> ${cell.status.b}`);
    if (cell.diff === null) out.push('  no record on one side, so only the status is compared');
    for (const r of cell.results) out.push(`  ${r.expectation}: ${r.a} -> ${r.b}`);
    if (cell.diff !== null && diffDiffers(cell.diff, allFlags)) {
      const [, ...body] = formatDiff(cell.diff, result.a, result.b, { allFlags }).trimEnd().split('\n');
      for (const line of body) out.push(line === '' ? '' : `  ${line}`);
    } else if (cell.diff !== null) {
      for (const w of cell.diff.warnings) out.push(`  Warning: ${w}`);
    }
  }
  for (const [label, cells] of [['Only in a', result.onlyA], ['Only in b', result.onlyB]] as const) {
    if (cells.length === 0) continue;
    out.push('', `${label}:`);
    for (const cell of cells) out.push(`  ${cellHeading(cell)}`);
  }
  const unchanged = result.cells.length - changed;
  out.push('', `${changed} cell${changed === 1 ? '' : 's'} changed, ${unchanged} not changed, ${result.onlyA.length + result.onlyB.length} on one side only`);
  return `${out.join('\n')}\n`;
}

/** Unlike `report`, a record that is named but cannot be read, or whose name leaves the folder, is an error. */
export async function loadSuiteForDiff(path: string, io: Io): Promise<LoadedSuite> {
  const dir = await resolveSuiteDir(path, io.stderr);
  const { manifest, records } = await loadSuite(dir);
  for (const cell of manifest.cells) {
    if (cell.record === undefined) continue;
    if (typeof cell.record !== 'string' || cell.record !== basename(cell.record) || cell.record === '' || cell.record === '..') {
      throw new Error(`${join(dir, 'suite.json')} names a record outside its folder: ${JSON.stringify(cell.record)}`);
    }
    if (!records.get(recordKey(cell.scenario, cell.variant, cell.labels.store, cell.labels.consent))) {
      throw new Error(`Cannot read the record ${join(dir, cell.record)}`);
    }
  }
  return { manifest, records, dir };
}

export async function suiteDiffCommand(args: { a: string; b: string; json: boolean; allFlags: boolean } & Omit<SuiteDiffOptions, 'allFlags'>, io: Io): Promise<number> {
  const [a, b] = [await loadSuiteForDiff(args.a, io), await loadSuiteForDiff(args.b, io)];
  const result = diffSuites(a, b, args, { a: args.a, b: args.b });
  io.stdout(args.json ? `${JSON.stringify(result, null, 2)}\n` : formatSuiteDiff(result, args.allFlags));
  return 0;
}
