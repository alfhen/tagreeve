import type { ValueClass } from './value-class.ts';
import { maskValuePath, sameGcdState, stripSandboxPrefix } from '@tagreeve/decoders';
import type { ConsentEpoch, Hit, HitIds, RunRecords } from '@tagreeve/core';
import { consentFields } from './scenario.ts';
import { epochForHit, judgeIndex, judgedAt } from './evaluate.ts';
import { builtInEventName, keepPushGroups, mappedEventName, normalizePushGroups, type EventMap } from './event-map.ts';
import { pushShapes, type PushGroup, type PushKind } from './push-shape.ts';

export interface DiffOptions {
  /** Adds the page path to the match key, with the Shopify sandbox prefix stripped. */
  byPage?: boolean;
  /** Merges the frame kinds of the pushes, so an event that moved to another frame is the same event. */
  acrossFrames?: boolean;
  /** Renames events and key paths of the first run to those of the second, for the `dataLayer` comparison. */
  eventMap?: EventMap;
}

export interface DiffKey {
  epoch: string;
  vendor: string;
  event: string;
  page?: string;
}

export interface DiffHit {
  hitId: string;
  t: number;
  step: string;
  /** The page as recorded. */
  page: string | null;
}

export interface ValueChange {
  field: string;
  a: string;
  b: string;
}

export interface ChangedHit {
  key: DiffKey;
  a: DiffHit;
  b: DiffHit;
  consent: ValueChange[];
  ids: ValueChange[];
}

export interface CountMismatch {
  key: DiffKey;
  a: number;
  b: number;
}

export interface FlagChange {
  host: string;
  kind: string;
  a: number;
  b: number;
  /** True when the scenario allows this host with `allowUnknownDestination` in both runs. */
  allowed: boolean;
}

export interface DiffResult {
  warnings: string[];
  added: Array<{ key: DiffKey } & DiffHit>;
  removed: Array<{ key: DiffKey } & DiffHit>;
  changed: ChangedHit[];
  countMismatches: CountMismatch[];
  flags: FlagChange[];
  /** Set when either run has pushes. Push changes are never a failure. */
  dataLayer?: PushDiff;
}

const NO_EPOCH = 'none';
const SERVER_UNLINKED = 'server';

export function diffRuns(a: RunRecords, b: RunRecords, options: DiffOptions = {}): DiffResult {
  const result: DiffResult = { warnings: [], added: [], removed: [], changed: [], countMismatches: [], flags: [] };

  const versionA = a.run.recordSchemaVersion ?? 0;
  const versionB = b.run.recordSchemaVersion ?? 0;
  if (versionA !== versionB) {
    result.warnings.push(
      `The runs have different record schema versions (${versionA} and ${versionB}). The diff may show changes that are only differences in the record shape.`,
    );
  }

  const stepsA = stepLabels(a);
  const stepsB = stepLabels(b);
  const groupsA = groupHits(a, options);
  const groupsB = groupHits(b, options);
  const ids = [...new Set([...groupsA.keys(), ...groupsB.keys()])].sort();

  for (const id of ids) {
    const ga = groupsA.get(id);
    const gb = groupsB.get(id);
    const key = (ga ?? gb)!.key;
    const hitsA = ga?.hits ?? [];
    const hitsB = gb?.hits ?? [];
    if (hitsA.length !== hitsB.length) result.countMismatches.push({ key, a: hitsA.length, b: hitsB.length });
    const paired = Math.min(hitsA.length, hitsB.length);
    for (let i = 0; i < paired; i++) {
      const ha = hitsA[i]!;
      const hb = hitsB[i]!;
      const consent = consentChanges(ha, hb);
      const idChanges = idPresenceChanges(ha.ids, hb.ids);
      if (consent.length || idChanges.length) {
        result.changed.push({ key, a: ref(ha, stepsA), b: ref(hb, stepsB), consent, ids: idChanges });
      }
    }
    for (const h of hitsA.slice(paired)) result.removed.push({ key, ...ref(h, stepsA) });
    for (const h of hitsB.slice(paired)) result.added.push({ key, ...ref(h, stepsB) });
  }

  result.flags = flagChanges(a, b);
  const pushesA = pushGroups(a);
  const pushesB = pushGroups(b);
  if (pushesA.length > 0 || pushesB.length > 0) {
    result.dataLayer = diffPushes(pushesA, pushesB, { acrossFrames: options.acrossFrames, epochOrder: epochOrder(b), eventMap: options.eventMap });
    result.warnings.push(...result.dataLayer.kindChanged.map(kindChangeWarning));
  }
  return result;
}

export interface PushRef {
  epoch: string;
  event: string;
  /** Absent when the push kinds were merged. */
  kind?: PushKind;
  /** A frame kind, or `any` when the frame kinds were merged. */
  frame: string;
  /** The first side's recorded name, when the event table or a user map joined it to this one. */
  renamedFrom?: string;
}

export interface PushPathChange extends PushRef {
  path: string;
  types: string[];
}

export interface PushTypeChange extends PushRef {
  path: string;
  a: string[];
  b: string[];
}

export interface PushClassChange extends PushRef {
  path: string;
  a: ValueClass[];
  b: ValueClass[];
}

export interface PushMove {
  event: string;
  /** The first side's recorded name, when the event table or a user map joined it to `event`. */
  renamedFrom?: string;
  /** The move type. Not the push kind: see `pushKind`. */
  kind: 'epoch' | 'frame';
  /** The push kind of the moved event. Absent when the push kinds were merged. */
  pushKind?: PushKind;
  from: string;
  to: string;
  /** The frame kind of an epoch move. */
  frame?: string;
  /** The epoch of a frame move. */
  epoch?: string;
}

export interface PushPathMove {
  event: string;
  renamedFrom?: string;
  path: string;
  types: string[];
  frame: string;
  /** Absent when the push kinds were merged. */
  pushKind?: PushKind;
  from: string;
  to: string;
}

export interface PushKindChange {
  epoch: string;
  event: string;
  frame: string;
  from: PushKind;
  to: PushKind;
  /** The first side's recorded name, when the event table or a user map joined it to `event`. */
  renamedFrom?: string;
}

export function kindChangeWarning(k: PushKindChange): string {
  return `push kind changed: ${k.event}${k.renamedFrom === undefined ? '' : ` (renamed from ${k.renamedFrom})`}`;
}

/** True when a group on either side has no push kind, so the two sides are compared without kinds. */
export function kindsMerged(a: PushGroup[], b: PushGroup[]): boolean {
  return [...a, ...b].some((g) => g.kind === undefined);
}

/** True when `from` and `to` are next to each other in `order` and each appears in it once. A move is only ever to such an epoch. */
export function neighbourEpochs(order: string[], from: string, to: string): boolean {
  const i = order.indexOf(from);
  const j = order.indexOf(to);
  return i >= 0 && j >= 0 && Math.abs(i - j) === 1 && order.filter((l) => l === from || l === to).length === 2;
}

export interface PushDiff {
  eventsAdded: PushRef[];
  eventsRemoved: PushRef[];
  pathsAdded: PushPathChange[];
  pathsRemoved: PushPathChange[];
  /** A key path that is missing in one epoch and new in the neighbour epoch, with the same event, push kind, frame and types. It is in neither `pathsAdded` nor `pathsRemoved`. */
  pathsMoved: PushPathMove[];
  typeChanges: PushTypeChange[];
  classChanges: PushClassChange[];
  moved: PushMove[];
  /** An event that has one group on each side, and a different push kind on each. The two groups are compared. */
  kindChanged: PushKindChange[];
  /** An event, a key path, a type or a push kind that differs. A move is not a change. Order and counts are not compared. */
  changed: boolean;
}

export interface PushDiffOptions {
  acrossFrames?: boolean;
  /** The labels of the current run's consent epochs, in order. A move is judged against this order. */
  epochOrder?: string[];
  /** A user map. It renames the events and paths of the first side to the names of the second. */
  eventMap?: EventMap;
}

function epochOrder(run: RunRecords): string[] {
  return [...run.consentEpochs].sort((x, y) => x.startT - y.startT).map((e) => e.label);
}

/** The push shapes of a run per consent epoch, event, push kind and frame kind. */
export function pushGroups(run: RunRecords): PushGroup[] {
  const epochs = [...run.consentEpochs].sort((x, y) => x.startT - y.startT);
  const byEpoch = new Map<string, RunRecords['dataLayerEvents']>();
  for (const e of run.dataLayerEvents) {
    const label = epochForHit(epochs, e.t)?.label ?? NO_EPOCH;
    byEpoch.set(label, [...(byEpoch.get(label) ?? []), e]);
  }
  const groups = new Map<string, { group: PushGroup; types: Map<string, Set<string>>; classes: Map<string, Set<ValueClass>> }>();
  for (const [epoch, dataLayerEvents] of [...byEpoch].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    for (const step of pushShapes({ steps: run.steps, dataLayerEvents }).steps) {
      for (const shape of step.events) {
        const id = JSON.stringify([epoch, shape.event, shape.kind, shape.frame]);
        const entry = groups.get(id) ?? groups.set(id, { group: { epoch, event: shape.event, kind: shape.kind, frame: shape.frame, paths: [] }, types: new Map(), classes: new Map() }).get(id)!;
        for (const p of shape.paths) {
          const set = entry.types.get(p.path) ?? entry.types.set(p.path, new Set()).get(p.path)!;
          for (const t of p.types) set.add(t);
          if (p.classes) {
            const classes = entry.classes.get(p.path) ?? entry.classes.set(p.path, new Set()).get(p.path)!;
            for (const c of p.classes) classes.add(c);
          }
        }
      }
    }
  }
  return [...groups]
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([, { group, types, classes }]) => ({
      ...group,
      paths: [...types].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([path, set]) => ({ path, types: [...set].sort(), ...(classes.has(path) ? { classes: [...classes.get(path)!].sort() } : {}) })),
    }));
}

interface PushNode {
  epoch: string;
  event: string;
  kind?: PushKind;
  frame: string;
  frames: string[];
  types: Map<string, string[]>;
  classes: Map<string, ValueClass[]>;
  renamedFrom?: string;
  joinedTo?: string;
}

export type NamedGroup = PushGroup & { renamedFrom?: string; joinedTo?: string };

/** An input group may carry a stray `joinedTo`; only `pairNames` may set it. */
const withoutJoin = (g: PushGroup): NamedGroup => {
  const copy: NamedGroup = { ...g };
  delete copy.joinedTo;
  return copy;
};

function pushNodes(groups: NamedGroup[], acrossFrames: boolean, mergeKinds: boolean): Map<string, PushNode> {
  const nodes = new Map<string, PushNode>();
  for (const g of groups) {
    const frame = acrossFrames ? 'any' : g.frame;
    const kind = mergeKinds ? undefined : g.kind;
    const id = JSON.stringify([g.epoch, g.event, kind ?? null, frame]);
    const node: PushNode = nodes.get(id) ?? { epoch: g.epoch, event: g.event, ...(kind === undefined ? {} : { kind }), frame, frames: [], types: new Map(), classes: new Map(), ...(g.renamedFrom === undefined ? {} : { renamedFrom: g.renamedFrom }), ...(g.joinedTo === undefined ? {} : { joinedTo: g.joinedTo }) };
    if (!node.frames.includes(g.frame)) node.frames.push(g.frame);
    for (const p of g.paths) node.types.set(p.path, [...new Set([...(node.types.get(p.path) ?? []), ...p.types])].sort());
    for (const p of g.paths) if (p.classes) node.classes.set(p.path, [...new Set([...(node.classes.get(p.path) ?? []), ...p.classes])].sort());
    nodes.set(id, node);
  }
  return nodes;
}

const nodeRef = (n: PushNode, renamedFrom: string | undefined = n.renamedFrom): PushRef => ({
  epoch: n.epoch,
  event: n.event,
  ...(n.kind === undefined ? {} : { kind: n.kind }),
  frame: n.frame,
  ...(renamedFrom === undefined ? {} : { renamedFrom }),
});

const epochEventId = (g: PushGroup): string => JSON.stringify([g.epoch, g.event]);

const byEventThenEpoch = (x: PushGroup, y: PushGroup): number => (x.event < y.event ? -1 : x.event > y.event ? 1 : x.epoch < y.epoch ? -1 : x.epoch > y.epoch ? 1 : 0);

export interface PairContext {
  /** The labels of the current run's consent epochs. Without it no join crosses epochs. */
  epochOrder?: string[];
  acrossFrames?: boolean;
  mergeKinds?: boolean;
}

/** Names each first-side group as the run recorded it. A name that only one side has in an epoch joins a one-side name of the other run, in the same epoch first, when the table or the user map says they are one event. The second side's name wins. A join across epochs forms only when the move matcher of `diffPushes` would accept it: neighbour epochs and the same kinds, frames and key path types. One (epoch, name) of the first side joins at most one of the second, and no join gives a first-side group an (epoch, name) that another first-side group has or was given. */
export function pairNames(a: PushGroup[], b: PushGroup[], userMap?: EventMap, context: PairContext = {}): NamedGroup[] {
  const inA = new Set(a.map(epochEventId));
  const inB = new Set(b.map(epochEventId));
  const unique = (groups: PushGroup[]): PushGroup[] => [...new Map(groups.map((g) => [epochEventId(g), g])).values()];
  const onlyA = unique(a.filter((g) => !inB.has(epochEventId(g)))).sort(byEventThenEpoch);
  const onlyB = unique(b.filter((g) => !inA.has(epochEventId(g)))).sort(byEventThenEpoch);
  const movedNames = new Set(onlyA.map((g) => g.event).filter((n) => onlyB.some((g) => g.event === n)));
  const normalized = normalizePushGroups(a, userMap);
  const shapeOf = (groups: PushGroup[], from: PushGroup[], epoch: string, event: string): string =>
    JSON.stringify(
      [...pushNodes(groups.filter((_, i) => from[i]!.epoch === epoch && from[i]!.event === event), context.acrossFrames ?? false, context.mergeKinds ?? false).values()]
        .map((n) => JSON.stringify([n.kind ?? null, n.frame, typesId(n)]))
        .sort(),
    );
  const canMove = (from: PushGroup, to: PushGroup): boolean =>
    neighbourEpochs(context.epochOrder ?? [], from.epoch, to.epoch) && shapeOf(normalized, a, from.epoch, from.event) === shapeOf(b, b, to.epoch, to.event);
  const taken = new Set(inA);
  const claimed = new Set<string>();
  const joined = new Map<string, string>();
  const joinedEpoch = new Map<string, string>();
  const pair = (sameEpoch: boolean): void => {
    for (const from of onlyA) {
      if (joined.has(epochEventId(from)) || (!sameEpoch && movedNames.has(from.event))) continue;
      const want = mappedEventName(from.event, userMap);
      const to = onlyB.find(
        (g) => !claimed.has(epochEventId(g)) && builtInEventName(g.event) === want && !taken.has(JSON.stringify([from.epoch, g.event])) && (sameEpoch ? g.epoch === from.epoch : !movedNames.has(g.event) && canMove(from, g)),
      );
      if (to === undefined) continue;
      claimed.add(epochEventId(to));
      taken.add(JSON.stringify([from.epoch, to.event]));
      joined.set(epochEventId(from), to.event);
      joinedEpoch.set(epochEventId(from), to.epoch);
    }
  };
  pair(true);
  pair(false);
  const kept = keepPushGroups(a, userMap);
  return normalized.map((g, i) => {
    const recorded = a[i]!;
    const to = joined.get(epochEventId(recorded));
    if (to === undefined) return withoutJoin(kept[i]!);
    const target = joinedEpoch.get(epochEventId(recorded))!;
    return { ...withoutJoin(g), event: to, renamedFrom: recorded.event, ...(target === recorded.epoch ? {} : { joinedTo: target }) };
  });
}
function typesId(n: PushNode): string {
  return JSON.stringify([...n.types].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
}

/** The object form holds the event name under `event`; the gtag form holds it in its arguments, so the path is no content difference in a kind-changed pair. A gtag body that has its own `event` key keeps the path on both sides. */
function withoutEventName(n: PushNode, other: PushNode): PushNode {
  if (n.kind !== 'object' || !n.types.has('event') || other.types.has('event')) return n;
  const types = new Map(n.types);
  types.delete('event');
  return { ...n, types };
}

/** Compares push shapes. Nothing here is drift: the caller reports the changes as warnings. A cross-epoch join made by `pairNames` is kept as a move to its epoch. Same-name moves with no join use a greedy match in node order: a known limit. */
export function diffPushes(a: PushGroup[], b: PushGroup[], options: PushDiffOptions = {}): PushDiff {
  const result: PushDiff = { eventsAdded: [], eventsRemoved: [], pathsAdded: [], pathsRemoved: [], pathsMoved: [], typeChanges: [], classChanges: [], moved: [], kindChanged: [], changed: false };
  const mergeKinds = kindsMerged(a, b);
  const order = options.epochOrder ?? [];
  const na = pushNodes(pairNames(a, b, options.eventMap, { epochOrder: order, acrossFrames: options.acrossFrames, mergeKinds }), options.acrossFrames ?? false, mergeKinds);
  const nb = pushNodes(b, options.acrossFrames ?? false, mergeKinds);
  const gone: PushNode[] = [];
  const fresh: PushNode[] = [];
  const compare = (x: PushNode, y: PushNode): void => {
    for (const [path, types] of y.types) {
      const before = x.types.get(path);
      if (!before) result.pathsAdded.push({ ...nodeRef(y, x.renamedFrom), path, types });
      else if (before.join() !== types.join()) result.typeChanges.push({ ...nodeRef(y, x.renamedFrom), path, a: before, b: types });
      else {
        const a = x.classes.get(path);
        const b = y.classes.get(path);
        if (a && b && a.join() !== b.join()) result.classChanges.push({ ...nodeRef(y, x.renamedFrom), path, a, b });
      }
    }
    for (const [path, types] of x.types) if (!y.types.has(path)) result.pathsRemoved.push({ ...nodeRef(x), path, types });
    if (x.frames.slice().sort().join() !== y.frames.slice().sort().join()) {
      result.moved.push({ event: y.event, ...(x.renamedFrom === undefined ? {} : { renamedFrom: x.renamedFrom }), kind: 'frame', ...(y.kind === undefined ? {} : { pushKind: y.kind }), epoch: y.epoch, from: x.frames.slice().sort().join('+'), to: y.frames.slice().sort().join('+') });
    }
  };
  for (const id of [...new Set([...na.keys(), ...nb.keys()])].sort()) {
    const x = na.get(id);
    const y = nb.get(id);
    if (!x) fresh.push(y!);
    else if (!y) gone.push(x);
    else compare(x, y);
  }

  const sole = (nodes: Map<string, PushNode>, n: PushNode): boolean =>
    [...nodes.values()].filter((o) => o.epoch === n.epoch && o.event === n.event && o.frame === n.frame).length === 1;
  for (const g of [...gone]) {
    const f = fresh.find((o) => o.epoch === g.epoch && o.event === g.event && o.frame === g.frame && g.kind !== undefined && o.kind !== undefined && sole(na, g) && sole(nb, o));
    if (!f) continue;
    gone.splice(gone.indexOf(g), 1);
    fresh.splice(fresh.indexOf(f), 1);
    result.kindChanged.push({ epoch: g.epoch, event: g.event, frame: g.frame, from: g.kind!, to: f.kind!, ...(g.renamedFrom === undefined ? {} : { renamedFrom: g.renamedFrom }) });
    compare(withoutEventName(g, f), withoutEventName(f, g));
  }

  const taken = new Set<PushNode>();
  const moveEpoch = (g: PushNode, to: PushNode): void => {
    taken.add(to);
    result.moved.push({ event: g.event, ...(g.renamedFrom === undefined ? {} : { renamedFrom: g.renamedFrom }), kind: 'epoch', ...(g.kind === undefined ? {} : { pushKind: g.kind }), frame: g.frame, from: g.epoch, to: to.epoch });
  };
  const loose: PushNode[] = [];
  for (const g of gone) {
    const bound = g.joinedTo === undefined ? undefined : fresh.find((f) => !taken.has(f) && f.epoch === g.joinedTo && f.event === g.event && f.kind === g.kind && f.frame === g.frame);
    if (bound) moveEpoch(g, bound);
    else loose.push(g);
  }
  for (const g of loose) {
    const match = fresh.find(
      (f) => !taken.has(f) && f.event === g.event && f.kind === g.kind && f.frame === g.frame && typesId(f) === typesId(g) && neighbourEpochs(order, g.epoch, f.epoch),
    );
    if (!match) {
      result.eventsRemoved.push({ ...nodeRef({ ...g, renamedFrom: undefined }), event: g.renamedFrom ?? g.event });
      continue;
    }
    moveEpoch(g, match);
  }
  for (const f of fresh) if (!taken.has(f)) result.eventsAdded.push(nodeRef(f));
  const paired = new Set<PushPathChange>();
  for (const r of result.pathsRemoved) {
    const to = result.pathsAdded.find(
      (n) => !paired.has(n) && n.event === r.event && n.kind === r.kind && n.frame === r.frame && n.path === r.path && n.types.join() === r.types.join() && neighbourEpochs(order, r.epoch, n.epoch),
    );
    if (!to) continue;
    paired.add(to);
    paired.add(r);
    result.pathsMoved.push({ event: r.event, ...(r.renamedFrom === undefined ? {} : { renamedFrom: r.renamedFrom }), path: r.path, types: r.types, frame: r.frame, ...(r.kind === undefined ? {} : { pushKind: r.kind }), from: r.epoch, to: to.epoch });
  }
  result.pathsRemoved = result.pathsRemoved.filter((r) => !paired.has(r));
  result.pathsAdded = result.pathsAdded.filter((n) => !paired.has(n));
  result.changed = result.eventsAdded.length + result.eventsRemoved.length + result.pathsAdded.length + result.pathsRemoved.length + result.typeChanges.length + result.classChanges.length + result.kindChanged.length > 0;
  return result;
}

export interface ShapeFields {
  /** The four consent states, then raw `gcs` and `gcd` (empty when absent). */
  consent: Record<string, string>;
  /** Sorted names of the IDs that are present. */
  ids: string[];
}

export interface ShapeTuple extends ShapeFields {
  count: number;
}

export interface ShapeKey {
  key: DiffKey;
  tuples: ShapeTuple[];
  /** Set in a baseline for a key that a run may lack. Never set by `hitShape`. */
  optional?: true;
}

export interface ShapeChange extends ShapeFields {
  key: DiffKey;
  /** True when the key has no tuples on the other side. */
  wholeKey: boolean;
}

export interface ShapeCountChange extends ShapeFields {
  key: DiffKey;
  a: number;
  b: number;
}

export interface ShapeGcdLetters extends ShapeFields {
  key: DiffKey;
  /** The `gcd` of the first side and of the second. */
  a: string;
  b: string;
}

export interface ShapeDiff {
  added: ShapeChange[];
  removed: ShapeChange[];
  countChanges: ShapeCountChange[];
  /** Tuples that differ only in `gcd` letters of the same state. Not drift. */
  gcdLetters: ShapeGcdLetters[];
  moved: ShapeMove[];
  /** A key or tuple on one side only. A count change is not drift. */
  drift: boolean;
}

/** Groups the hits by match key and by the tuple of compared fields, with a count per tuple. Holds no hit ID, time, URL or value. */
export function hitShape(run: RunRecords, options: DiffOptions = {}): ShapeKey[] {
  const out: ShapeKey[] = [];
  const groups = groupHits(run, options);
  for (const id of [...groups.keys()].sort()) {
    const group = groups.get(id)!;
    const tuples = new Map<string, ShapeTuple>();
    for (const hit of group.hits) {
      const fields = shapeFields(hit);
      const tupleId = JSON.stringify(fields);
      const tuple = tuples.get(tupleId) ?? { ...fields, count: 0 };
      tuple.count += 1;
      tuples.set(tupleId, tuple);
    }
    out.push({ key: group.key, tuples: [...tuples].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([, t]) => t) });
  }
  return out;
}

function shapeFields(hit: Hit): ShapeFields {
  const consent: Record<string, string> = {};
  for (const f of consentFields) consent[f] = hit.consent[f];
  for (const f of ['gcs', 'gcd']) consent[f] = hit.consent.raw[f] ?? '';
  const ids = [...idPresence(hit.ids)].filter(([, present]) => present).map(([name]) => name).sort();
  return { consent, ids };
}

export interface ShapeMove {
  vendor: string;
  event: string;
  page?: string;
  from: string;
  to: string;
  /** Hits that moved. */
  count: number;
}

export interface ShapeDiffOptions {
  /** The labels of the current run's consent epochs, in order. A move is judged against this order. */
  epochOrder?: string[];
}

const keyId = (k: DiffKey) => JSON.stringify([k.epoch, k.vendor, k.event, k.page ?? null]);
const groupId = (k: DiffKey) => JSON.stringify([k.vendor, k.event, k.page ?? null]);
// Sorted, so a file saved with sorted keys (`jq -S`) gives the same id as one in field order.
const tupleId = (t: ShapeFields) => JSON.stringify([Object.entries(t.consent).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)), t.ids]);

function sameButGcdLetters(x: ShapeTuple, y: ShapeTuple): boolean {
  const { gcd: gx = '', ...cx } = x.consent;
  const { gcd: gy = '', ...cy } = y.consent;
  return JSON.stringify([Object.entries(cx).sort(), x.ids]) === JSON.stringify([Object.entries(cy).sort(), y.ids]) && sameGcdState(gx, gy);
}

const total = (k: ShapeKey | undefined) => (k?.tuples ?? []).reduce((n, t) => n + t.count, 0);

function tupleCounts(k: ShapeKey | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of k?.tuples ?? []) out.set(tupleId(t), (out.get(tupleId(t)) ?? 0) + t.count);
  return out;
}

function contains(big: Map<string, number>, small: Map<string, number>): boolean {
  for (const [id, n] of small) if ((big.get(id) ?? 0) < n) return false;
  return true;
}

/** The tuples of `k` that `other` does not account for, counted per ID set. Consent fields are dropped. */
function surplusByIds(k: ShapeKey | undefined, other: ShapeKey | undefined): Map<string, number> {
  const out = new Map<string, number>();
  const rest = tupleCounts(other);
  for (const t of k?.tuples ?? []) {
    const id = tupleId(t);
    const used = Math.min(rest.get(id) ?? 0, t.count);
    rest.set(id, (rest.get(id) ?? 0) - used);
    const extra = t.count - used;
    if (extra > 0) out.set(JSON.stringify(t.ids), (out.get(JSON.stringify(t.ids)) ?? 0) + extra);
  }
  return out;
}

function sameCounts(x: Map<string, number>, y: Map<string, number>): boolean {
  return x.size === y.size && contains(x, y) && contains(y, x);
}

/**
 * One group (vendor, event, page) moved when its total is the same, exactly two epochs differ, they are
 * neighbours in the run's order, and every hit that stayed matches. The hits that moved may differ in consent fields, not in IDs. Any other change is drift.
 */
function findMove(epochs: Map<string, { a?: ShapeKey; b?: ShapeKey }>, order: string[]): { from: string; to: string; count: number } | undefined {
  const changed = [...epochs].filter(([, e]) => total(e.a) !== total(e.b));
  if (changed.length !== 2) return undefined;
  const [[e1, v1], [e2, v2]] = changed as [[string, { a?: ShapeKey; b?: ShapeKey }], [string, { a?: ShapeKey; b?: ShapeKey }]];
  const d1 = total(v1.b) - total(v1.a);
  if (d1 + total(v2.b) - total(v2.a) !== 0) return undefined;
  const [from, to] = d1 < 0 ? [[e1, v1], [e2, v2]] as const : [[e2, v2], [e1, v1]] as const;
  if (!neighbourEpochs(order, from[0], to[0])) return undefined;
  if (!contains(tupleCounts(from[1].a), tupleCounts(from[1].b))) return undefined;
  if (!contains(tupleCounts(to[1].b), tupleCounts(to[1].a))) return undefined;
  if (!sameCounts(surplusByIds(from[1].a, from[1].b), surplusByIds(to[1].b, to[1].a))) return undefined;
  return { from: from[0], to: to[0], count: Math.abs(d1) };
}

/** Drift is a key or tuple on one side only. The order of hits and their counts do not matter. Hits that moved across one consent answer are listed in `moved` and are not drift. */
export function diffShapes(a: ShapeKey[], b: ShapeKey[], options: ShapeDiffOptions = {}): ShapeDiff {
  const result: ShapeDiff = { added: [], removed: [], countChanges: [], gcdLetters: [], moved: [], drift: false };
  const ia = new Map(a.map((k) => [keyId(k.key), k]));
  const ib = new Map(b.map((k) => [keyId(k.key), k]));

  const groups = new Map<string, Map<string, { a?: ShapeKey; b?: ShapeKey }>>();
  for (const [side, index] of [['a', ia], ['b', ib]] as const) {
    for (const k of index.values()) {
      const epochs = groups.get(groupId(k.key)) ?? new Map();
      epochs.set(k.key.epoch, { ...epochs.get(k.key.epoch), [side]: k });
      groups.set(groupId(k.key), epochs);
    }
  }
  const skipped = new Set<string>();
  for (const epochs of groups.values()) {
    const move = findMove(epochs, options.epochOrder ?? []);
    if (!move) continue;
    const key = (epochs.get(move.from)!.a ?? epochs.get(move.from)!.b)!.key;
    result.moved.push({ vendor: key.vendor, event: key.event, ...(key.page === undefined ? {} : { page: key.page }), ...move });
    for (const label of [move.from, move.to]) skipped.add(keyId({ ...key, epoch: label }));
  }

  for (const id of [...new Set([...ia.keys(), ...ib.keys()])].sort()) {
    if (skipped.has(id)) continue;
    const ka = ia.get(id);
    const kb = ib.get(id);
    const key = (ka ?? kb)!.key;
    const ta = new Map((ka?.tuples ?? []).map((t) => [tupleId(t), t]));
    const tb = new Map((kb?.tuples ?? []).map((t) => [tupleId(t), t]));
    const lost = [...ta]
      .map(([tid, t]) => ({ tid, t, left: tb.has(tid) ? Math.max(0, t.count - tb.get(tid)!.count) : t.count, covered: 0 }))
      .filter((l) => l.left > 0);
    for (const [tid, t] of tb) {
      const before = ta.get(tid);
      let need = before ? Math.max(0, t.count - before.count) : t.count;
      let first: (typeof lost)[number] | undefined;
      while (need > 0) {
        const cand = lost.find((l) => l.left > 0 && l.tid !== tid && sameButGcdLetters(l.t, t));
        if (!cand) break;
        const n = Math.min(need, cand.left);
        need -= n;
        cand.left -= n;
        if (!tb.has(cand.tid)) cand.covered += n;
        first ??= cand;
        result.gcdLetters.push({ key, consent: t.consent, ids: t.ids, a: cand.t.consent.gcd ?? '', b: t.consent.gcd ?? '' });
      }
      if (before) {
        if (before.count !== t.count) result.countChanges.push({ key, consent: t.consent, ids: t.ids, a: before.count, b: t.count });
      } else if (first && !tb.has(first.tid)) {
        first.left = 0;
        first.covered += need;
        if (first.t.count !== t.count) result.countChanges.push({ key, consent: t.consent, ids: t.ids, a: first.t.count, b: t.count });
      } else if (first && need > 0) {
        // The paired gcd-letter tuple is still in the run, so the hits it could not cover are a count change, not an addition.
        if (first.t.count !== t.count) result.countChanges.push({ key, consent: t.consent, ids: t.ids, a: first.t.count, b: t.count });
      } else if (need > 0) {
        // A gone tuple that already paired with a new one also covers the later new tuples of the same state: the split is a letter change plus a count change.
        const gone = lost.find((l) => l.covered > 0 && !tb.has(l.tid) && sameButGcdLetters(l.t, t));
        if (gone) {
          // Each count line reads from the gone tuple's count to the hits its new tuples hold so far, so a later line is cumulative.
          gone.covered += t.count;
          if (gone.t.count !== gone.covered) result.countChanges.push({ key, consent: t.consent, ids: t.ids, a: gone.t.count, b: gone.covered });
        } else result.added.push({ key, consent: t.consent, ids: t.ids, wholeKey: !ka });
      }
    }
    for (const l of lost) {
      if (l.left <= 0 || tb.has(l.tid)) continue;
      if (l.left < l.t.count) result.countChanges.push({ key, consent: l.t.consent, ids: l.t.ids, a: l.t.count, b: l.t.count - l.left });
      else result.removed.push({ key, consent: l.t.consent, ids: l.t.ids, wholeKey: !kb });
    }
  }
  result.drift = result.added.length > 0 || result.removed.length > 0;
  return result;
}

/** The page diff prints: a URL as its path, any other value cut at the first ? or #, or (other) when that does not start with /. */
export function shownPage(page: string): string {
  try {
    return new URL(page).pathname;
  } catch {
    const cut = page.split(/[?#]/, 1)[0] ?? '';
    return cut.startsWith('/') ? cut : '(other)';
  }
}

function ref(h: Hit, steps: Map<string, string>): DiffHit {
  return { hitId: h.id, t: h.t, step: h.stepId ? (steps.get(h.stepId) ?? '') : '', page: h.page === null ? null : shownPage(h.page) };
}

function stepLabels(run: RunRecords): Map<string, string> {
  return new Map(run.steps.map((s) => [s.id as string, s.label]));
}

interface Group {
  key: DiffKey;
  hits: Hit[];
}

function groupHits(run: RunRecords, options: DiffOptions): Map<string, Group> {
  const epochs: ConsentEpoch[] = [...run.consentEpochs].sort((x, y) => x.startT - y.startT);
  const frames = new Map(run.requests.map((r) => [r.id as string, r.frameUrl]));
  const index = judgeIndex(run.hits, run.requests);
  const placedAt = new Map(run.hits.map((h) => [h, judgedAt(h, index)]));
  const groups = new Map<string, Group>();
  for (const hit of [...run.hits].sort((x, y) => (placedAt.get(x) ?? Infinity) - (placedAt.get(y) ?? Infinity) || x.t - y.t)) {
    const at = placedAt.get(hit);
    const key: DiffKey = {
      epoch: at === undefined ? SERVER_UNLINKED : (epochForHit(epochs, at)?.label ?? NO_EPOCH),
      vendor: hit.vendor,
      event: hit.event ?? '',
    };
    if (options.byPage) key.page = pagePath(hit.page ?? frames.get(hit.requestId) ?? null);
    const id = JSON.stringify(key);
    const group = groups.get(id) ?? { key, hits: [] };
    group.hits.push(hit);
    groups.set(id, group);
  }
  return groups;
}

function pagePath(page: string | null): string {
  if (page === null) return '';
  let path: string;
  try {
    path = stripSandboxPrefix(new URL(page).pathname);
  } catch {
    path = stripSandboxPrefix(page);
  }
  return maskValuePath(path, '*');
}

function consentChanges(a: Hit, b: Hit): ValueChange[] {
  const changes: ValueChange[] = [];
  for (const f of consentFields) {
    if (a.consent[f] !== b.consent[f]) changes.push({ field: f, a: a.consent[f], b: b.consent[f] });
  }
  for (const f of ['gcs', 'gcd']) {
    const va = a.consent.raw[f];
    const vb = b.consent.raw[f];
    if (va !== vb) changes.push({ field: f, a: va ?? '', b: vb ?? '' });
  }
  return changes;
}

function idPresence(ids: HitIds): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const [name, value] of Object.entries(ids)) {
    if (typeof value === 'boolean') out.set(name, value);
    else if (name === 'hashes' && value) {
      for (const [hash, h] of Object.entries(value)) out.set(`hashes.${hash}`, h.present);
    }
  }
  return out;
}

function idPresenceChanges(a: HitIds, b: HitIds): ValueChange[] {
  const pa = idPresence(a);
  const pb = idPresence(b);
  const names = [...new Set([...pa.keys(), ...pb.keys()])].sort();
  const changes: ValueChange[] = [];
  for (const name of names) {
    const va = pa.get(name) ?? false;
    const vb = pb.get(name) ?? false;
    if (va !== vb) changes.push({ field: name, a: va ? 'present' : 'absent', b: vb ? 'present' : 'absent' });
  }
  return changes;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** The built-in check lists only the blocked flags as evidence when it fails, and every unknown flag when it passes. */
function allowedFlagIds(run: RunRecords): Set<string> {
  // A platformHost flag never fails a run, so it counts as allowed whatever the built-in check says.
  const platform = run.flags.filter((f) => f.kind === 'platformHost').map((f) => f.id as string);
  const check = run.results.find((r) => r.expectation === 'builtin: unknownDestination');
  if (!check) return new Set(platform);
  const unknown = run.flags.filter((f) => f.kind === 'unknownDestination').map((f) => f.id as string);
  const blocked = new Set(check.pass ? [] : check.evidence);
  return new Set([...platform, ...unknown.filter((id) => !blocked.has(id))]);
}

interface FlagCount {
  n: number;
  allowed: boolean;
}

function flagCounts(run: RunRecords): Map<string, FlagCount> {
  const requestHosts = new Map(run.requests.map((r) => [r.id as string, hostOf(r.url)]));
  const hitHosts = new Map(run.hits.map((h) => [h.id as string, requestHosts.get(h.requestId) ?? '']));
  const allowedIds = allowedFlagIds(run);
  const counts = new Map<string, FlagCount>();
  for (const flag of run.flags) {
    const host = flag.recordIds.map((id) => requestHosts.get(id) ?? hitHosts.get(id)).find((h) => h) ?? '';
    const key = JSON.stringify([host, flag.kind]);
    const count = counts.get(key) ?? { n: 0, allowed: true };
    count.n += 1;
    count.allowed &&= allowedIds.has(flag.id as string);
    counts.set(key, count);
  }
  return counts;
}

function flagChanges(a: RunRecords, b: RunRecords): FlagChange[] {
  const ca = flagCounts(a);
  const cb = flagCounts(b);
  const changes: FlagChange[] = [];
  for (const key of [...new Set([...ca.keys(), ...cb.keys()])].sort()) {
    const na = ca.get(key);
    const nb = cb.get(key);
    if ((na?.n ?? 0) === (nb?.n ?? 0)) continue;
    const [host, kind] = JSON.parse(key) as [string, string];
    const allowed = (!na || na.allowed) && (!nb || nb.allowed);
    changes.push({ host, kind, a: na?.n ?? 0, b: nb?.n ?? 0, allowed });
  }
  return changes;
}
