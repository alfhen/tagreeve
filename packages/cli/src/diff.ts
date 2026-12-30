import { readRun, type RunRecords } from '@tagreeve/core';
import { readFile, stat } from 'node:fs/promises';
import { diffRuns, parseEventMap, shownPage, type ChangedHit, type DiffKey, type DiffResult, type PushDiff } from '@tagreeve/expect';
import { UsageError, type DiffArgs } from './args.ts';
import type { Io } from './run.ts';
import { suiteDiffCommand } from './suite-diff.ts';

type Tree = Map<string, Map<string, Map<string, string[]>>>;

function where(key: DiffKey, step: string, rawPage?: string | null): string {
  const page = key.page ? shownPage(key.page) : '';
  const raw = rawPage && page && shownPage(rawPage) !== page ? `, recorded as ${shownPage(rawPage)}` : '';
  const parts = [step && `step "${step}"`, page && `page ${page}${raw}`].filter(Boolean);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

function recordedPages(c: ChangedHit): string {
  if (!c.key.page || (c.a.page === null && c.b.page === null)) return '';
  const page = shownPage(c.key.page);
  const differs = [c.a.page, c.b.page].some((p) => p !== null && shownPage(p) !== page);
  const show = (p: string | null) => (p === null ? '(none)' : shownPage(p));
  return differs ? `, recorded as ${show(c.a.page)} -> ${show(c.b.page)}` : '';
}

function add(tree: Tree, key: DiffKey, line: string): void {
  const event = key.event || '(no event)';
  const vendors = tree.get(key.epoch) ?? new Map();
  const events = vendors.get(key.vendor) ?? new Map();
  const lines = events.get(event) ?? [];
  lines.push(line);
  events.set(event, lines);
  vendors.set(key.vendor, events);
  tree.set(key.epoch, vendors);
}

/** A flag count change, with the host when the flag has one. Shared by the terminal and the suite report. */
export function flagChangeLabel(f: { kind: string; host: string; a: number; b: number }): string {
  return `${f.host ? `${f.kind} ${f.host}` : f.kind}: ${f.a} -> ${f.b}`;
}

/** The one place that writes a frame-move line. `parseFrameMove` reads it back; keep the two together. */
function frameMoveText(event: string, from: string, to: string, epoch: string | undefined): string {
  return `moved event ${event} from frame ${from} to ${to} [epoch ${epoch}]`;
}

const FRAME_MOVE = /^dataLayer moved event .+ from frame (\S+) to (\S+) \[epoch [^\]]+\]$/;

/** The frame pair of a `dataLayer moved event ... from frame` line, or undefined for any other line. */
export function parseFrameMove(line: string): { from: string; to: string } | undefined {
  const m = FRAME_MOVE.exec(line);
  return m ? { from: m[1]!, to: m[2]! } : undefined;
}

/** One line per push change, with key paths, types and classes but no values. */
export function describePushDiff(d: PushDiff): string[] {
  const named = (r: { event: string; renamedFrom?: string }) => (r.renamedFrom === undefined ? r.event : `${r.event} (renamed from ${r.renamedFrom})`);
  const at = (r: { epoch: string; frame: string; kind?: string }) => `[epoch ${r.epoch}, frame ${r.frame}${r.kind === undefined ? '' : `, kind ${r.kind}`}]`;
  return [
    ...d.eventsRemoved.map((r) => `removed event ${r.event} ${at(r)}`),
    ...d.eventsAdded.map((r) => `new event ${r.event} ${at(r)}`),
    ...d.pathsRemoved.map((p) => `missing path ${p.path} (${p.types.join('|')}) in ${named(p)} ${at(p)}`),
    ...d.pathsAdded.map((p) => `new path ${p.path} (${p.types.join('|')}) in ${named(p)} ${at(p)}`),
    ...d.pathsMoved.map((p) => `moved path ${p.path} (${p.types.join('|')}) in ${named(p)} from epoch ${p.from} to ${p.to} [frame ${p.frame}]`),
    ...d.classChanges.map((p) => `class change ${p.path}: ${p.a.join('|')} -> ${p.b.join('|')} in ${named(p)} ${at(p)}`),
    ...d.typeChanges.map((p) => `type change ${p.path}: ${p.a.join('|')} -> ${p.b.join('|')} in ${named(p)} ${at(p)}`),
    ...d.moved.map((m) =>
      m.kind === 'frame'
        ? frameMoveText(named(m), m.from, m.to, m.epoch)
        : `moved event ${named(m)} from epoch ${m.from} to ${m.to} [frame ${m.frame}]`,
    ),
  ];
}

const FRAME_LINE = /^dataLayer (removed|new) event (.+) \[epoch ([^,\]]+), frame ([^,\]]+)(?:, kind ([^\]]+))?\]$/;

/**
 * Baseline text only. Pairs one removed and one new event line that differ only in frame into one moved line,
 * where the removed line was. Stricter than `diff --across-frames`: an ambiguous pair stays two lines.
 */
export function foldFrameMoves(warnings: string[]): string[] {
  const parsed = warnings.map((w) => {
    const m = FRAME_LINE.exec(w);
    return m ? { side: m[1]!, event: m[2]!, epoch: m[3]!, frame: m[4]!, key: JSON.stringify([m[2], m[3], m[5] ?? null]) } : undefined;
  });
  const groups = new Map<string, { removed: number[]; added: number[] }>();
  parsed.forEach((p, i) => {
    if (!p) return;
    const g = groups.get(p.key) ?? { removed: [], added: [] };
    (p.side === 'removed' ? g.removed : g.added).push(i);
    groups.set(p.key, g);
  });
  const replace = new Map<number, string>();
  const drop = new Set<number>();
  for (const { removed, added } of groups.values()) {
    if (removed.length !== 1 || added.length !== 1) continue;
    const r = parsed[removed[0]!]!;
    const a = parsed[added[0]!]!;
    if (r.frame === a.frame) continue;
    replace.set(removed[0]!, `dataLayer ${frameMoveText(r.event, r.frame, a.frame, r.epoch)}`);
    drop.add(added[0]!);
  }
  if (replace.size === 0) return warnings;
  return warnings.flatMap((w, i) => (drop.has(i) ? [] : [replace.get(i) ?? w]));
}

const PATH_WARNINGS = [
  ['dataLayer missing path ', 'missing'],
  ['dataLayer new path ', 'new'],
  ['dataLayer moved path ', 'moved'],
  ['dataLayer type change ', 'type change'],
  ['dataLayer class change ', 'class change'],
] as const;

/** Suite text and the stderr log of a cell fold the per-path and frame-move dataLayer warnings into lines of counts. `run --json` keeps every line. */
export function foldPathWarnings(warnings: string[]): string[] {
  const counts = PATH_WARNINGS.map(() => 0);
  const frames = new Map<string, number>();
  const rest = foldFrameMoves(warnings).filter((w) => {
    const move = parseFrameMove(w);
    if (move) {
      const pair = `${move.from} to ${move.to}`;
      frames.set(pair, (frames.get(pair) ?? 0) + 1);
      return false;
    }
    const i = PATH_WARNINGS.findIndex(([prefix]) => w.startsWith(prefix));
    if (i >= 0) counts[i]!++;
    return i < 0;
  });
  const parts = PATH_WARNINGS.flatMap(([, label], i) => (counts[i]! > 0 ? [`${counts[i]} ${label}${(label === 'type change' || label === 'class change') && counts[i] !== 1 ? 's' : ''}`] : []));
  if (frames.size > 0) rest.push(`dataLayer events moved frame: ${[...frames].map(([pair, n]) => `${n} from ${pair}`).join(', ')}. Run with --json for the events.`);
  return parts.length > 0 ? [...rest, `dataLayer paths changed: ${parts.join(', ')}. Run with --json for the paths.`] : rest;
}

/** Text of `run --baseline`: missing paths, type changes and class changes stay, new and moved paths fold into one line after the others. `--json` keeps every line. */
export function foldRunPathWarnings(warnings: string[]): string[] {
  let added = 0;
  let moved = 0;
  const rest = foldFrameMoves(warnings).filter((w) => {
    if (w.startsWith('dataLayer new path ')) added++;
    else if (w.startsWith('dataLayer moved path ')) moved++;
    else return true;
    return false;
  });
  const parts = [...(added > 0 ? [`${added} new`] : []), ...(moved > 0 ? [`${moved} moved`] : [])];
  return parts.length > 0 ? [...rest, `dataLayer new or moved paths: ${parts.join(', ')}. Run with --json for the paths.`] : rest;
}

const BLOCKED_MARK = ' (vendor host blocked)';

/** The vendors a run's `vendorHostBlocked` flags name. A detail that is not `<host> (<vendors>): ...` names none. */
export function blockedVendorsOf(flags: readonly { kind: string; detail: string }[]): Set<string> {
  const vendors = new Set<string>();
  for (const f of flags) {
    if (f.kind !== 'vendorHostBlocked') continue;
    const m = /^\S+ \(([^)]+)\): /.exec(f.detail);
    for (const v of m?.[1]?.split(', ') ?? []) if (v) vendors.add(v);
  }
  return vendors;
}

/** Text only: a whole-key `removed <vendor> ...` line of a blocked vendor gets a mark. A tuple, added or count line keeps hits of the vendor, so it gets none. Returns a copy. */
export function markBlockedRemovals(changes: readonly string[], vendors: ReadonlySet<string>): string[] {
  return changes.map((line) => {
    if (vendors.size === 0 || !line.startsWith('removed ')) return line;
    const vendor = line.slice('removed '.length).split(' ', 1)[0]!;
    return vendor !== 'tuple' && vendors.has(vendor) ? `${line}${BLOCKED_MARK}` : line;
  });
}

/** The part after the added and removed counts of a Baseline line. Empty at 0 count changes. */
export function countChangeText(n: number): string {
  return n === 0 ? '' : `; ${n} count change${n === 1 ? '' : 's'}, not drift`;
}

export function formatDiff(result: DiffResult, a: string, b: string, options: { allFlags?: boolean } = {}): string {
  const tree: Tree = new Map();
  for (const h of result.added) add(tree, h.key, `added${where(h.key, h.step, h.page)}: ${h.hitId}`);
  for (const h of result.removed) add(tree, h.key, `removed${where(h.key, h.step, h.page)}: ${h.hitId}`);
  for (const c of result.changed) {
    const changes = [...c.consent, ...c.ids].map((v) => `${v.field} ${v.a} -> ${v.b}`).join(', ');
    const moved = c.a.step === c.b.step ? '' : `, step "${c.a.step}" -> "${c.b.step}"`;
    const step = c.a.step === c.b.step ? c.a.step : '';
    add(tree, c.key, `changed${where(c.key, step)}${moved}${recordedPages(c)}: ${changes} (${c.a.hitId} -> ${c.b.hitId})`);
  }

  for (const m of result.countMismatches) add(tree, m.key, `count ${m.a} -> ${m.b}${where(m.key, '')} (pairing by order)`);

  const shownFlags = options.allFlags ? result.flags : result.flags.filter((f) => !f.allowed);
  const hiddenFlags = result.flags.length - shownFlags.length;

  const pushLines = result.dataLayer ? describePushDiff(result.dataLayer) : [];

  const out = [`Diff ${a} -> ${b}`];
  for (const warning of result.warnings) out.push(`Warning: ${warning}`);
  if (tree.size === 0 && shownFlags.length === 0 && pushLines.length === 0) out.push('No differences.');
  for (const [epoch, vendors] of [...tree].sort(([x], [y]) => x.localeCompare(y))) {
    out.push('', `Epoch ${epoch}`);
    for (const [vendor, events] of [...vendors].sort(([x], [y]) => x.localeCompare(y))) {
      out.push(`  ${vendor}`);
      for (const [event, lines] of [...events].sort(([x], [y]) => x.localeCompare(y))) {
        out.push(`    ${event}`);
        for (const line of lines) out.push(`      ${line}`);
      }
    }
  }
  if (pushLines.length) {
    out.push('', 'dataLayer');
    for (const line of pushLines) out.push(`  ${line}`);
  }
  if (shownFlags.length) {
    out.push('', 'Flags');
    for (const f of shownFlags) out.push(`  ${flagChangeLabel(f)}`);
  }
  if (hiddenFlags) out.push('', `${hiddenFlags} flag count change${hiddenFlags === 1 ? '' : 's'} for hosts allowed by allowUnknownDestination or platform hosts not shown (use --all-flags)`);
  return `${out.join('\n')}\n`;
}

async function load(path: string): Promise<RunRecords> {
  try {
    return await readRun(path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.includes(path) ? message : `Cannot read ${path}: ${message}`);
  }
}

async function readMap(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    throw new Error(`Cannot read the event map ${path}.`);
  }
}

/** Returns 0 once both files read. An unreadable or invalid file throws, and main turns that into exit 2. */
export async function diffCommand(args: DiffArgs, io: Io): Promise<number> {
  const folders = await Promise.all([args.a, args.b].map(async (path) => (await stat(path).catch(() => undefined))?.isDirectory() ?? false));
  if (folders[0] !== folders[1]) throw new UsageError('diff takes two JSONL files or two suite folders, not one of each', 'diff');
  const mapFile = args.eventMap;
  const readEventMap = async () => (mapFile === undefined ? undefined : parseEventMap(await readMap(mapFile), mapFile));
  if (folders[0]) return suiteDiffCommand(args, readEventMap, io);
  const [a, b] = await Promise.all([load(args.a), load(args.b)]);
  const eventMap = await readEventMap();
  const result = diffRuns(a, b, { byPage: args.byPage, acrossFrames: args.acrossFrames, eventMap });
  for (const [path, run] of [[args.a, a], [args.b, b]] as const) {
    if (run.truncatedAtLine) result.warnings.push(`${path}: truncated at line ${run.truncatedAtLine}; later records are missing from the diff`);
  }
  io.stdout(args.json ? `${JSON.stringify(result, null, 2)}\n` : formatDiff(result, args.a, args.b, { allFlags: args.allFlags }));
  return 0;
}
