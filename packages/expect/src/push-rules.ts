import { globToRegExp, type DataLayerEvent } from '@tagreeve/core';
import { pushClassesOf, pushRootsOf, pushShapeOf, safeKey, typeOf, type PushDescription } from './push-shape.ts';
import { valueClass } from './value-class.ts';
import { countHolds, describeCount, type Rule } from './scenario.ts';

/** `**.name` matches `name` at any depth, on a dot boundary. Otherwise `*` matches any characters. */
export function fieldGlob(pattern: string): RegExp {
  if (!pattern.startsWith('**.')) return globToRegExp(pattern);
  return new RegExp(`^(?:.*\\.)?${globToRegExp(pattern.slice(3)).source.slice(1, -1)}$`);
}

export interface PushRuleInput {
  pushes: readonly DataLayerEvent[];
  /** Whether a push at this time is inside the rule's `before`, `in`, `after` and `from`. */
  inScope: (t: number) => boolean;
  /** The rule's scope as text, such as ` before consent`. */
  where: string;
  /** True when a `dataLayerIncomplete` or `dataLayerNotHooked` flag falls in the rule's scope. */
  hookIncomplete: boolean;
}

export interface PushRuleOutcome {
  pass: boolean;
  evidence: string[];
  message: string;
  severity?: 'warn';
}

interface Push {
  id: string;
  event: DataLayerEvent;
  t: number;
  shape: PushDescription;
  /** The leaf paths of the shape plus every object and array on the way to a leaf. */
  paths: Map<string, Set<string>>;
  /** Read only for a rule with `classes`, and only for its selected pushes. */
  classes?: Map<string, Set<string>>;
}

function withContainers(leaves: Map<string, Set<string>>): Map<string, Set<string>> {
  const all = new Map<string, Set<string>>();
  const add = (path: string, types: Iterable<string>) => {
    const set = all.get(path) ?? all.set(path, new Set()).get(path)!;
    for (const t of types) set.add(t);
  };
  for (const [path, types] of leaves) {
    add(path, types);
    for (let i = 1; i < path.length; i++) {
      if (path[i] === '.') add(path.slice(0, i), ['object']);
      else if (path.startsWith('[*]', i)) add(path.slice(0, i), ['array']);
    }
  }
  return all;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : /(s|x|ch|sh)$/.test(word) ? 'es' : 's'}`;

function holdsPath(push: Push, matcher: RegExp): boolean {
  for (const path of push.paths.keys()) if (matcher.test(path)) return true;
  return false;
}

/** The types found at a path, or `absent`. Several paths that a glob matches give one list. */
function typesAt(push: Push, matcher: RegExp): string[] {
  const found = new Set<string>();
  for (const [path, types] of push.paths) if (matcher.test(path)) for (const t of types) found.add(t);
  return found.size === 0 ? ['absent'] : [...found].sort();
}

/** What one push holds at a path: each string leaf's class, each other leaf's type, or `absent`. A matched object or array reads `object` or `array`. */
function leafKindsAt(push: Push, matcher: RegExp): string[] {
  const found = new Set<string>();
  for (const [path, types] of push.paths) {
    if (!matcher.test(path)) continue;
    for (const t of types) {
      if (t !== 'string') found.add(t);
    }
    for (const c of push.classes?.get(path) ?? []) found.add(c);
  }
  return found.size === 0 ? ['absent'] : [...found].sort();
}

const allowedOf = (listed: string | string[]) => (Array.isArray(listed) ? listed : [listed]);

interface Item {
  types: Set<string>;
  kinds: Set<string>;
}

/** Each node at or below `value` with its masked path relative to it: `.key` for an object key, `[*]` for an array element. */
function* below(value: unknown, rel = ''): Generator<[string, unknown]> {
  yield [rel, value];
  if (typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) for (const v of value) yield* below(v, `${rel}[*]`);
  else for (const [k, v] of Object.entries(value)) yield* below(v, `${rel}.${safeKey(k)}`);
}

/**
 * Reads a path with `[*]` level by level: the arrays the path names up to its first `[*]`, then from each of their items the arrays
 * the next part names, down to the last part, read from each last-level item. Each part is matched from the item it starts at, so
 * a match that runs through one item is never credited to another. An item that holds no array of the next level reads absent.
 * Undefined for a path without `[*]`.
 */
function itemsAt(roots: readonly [string, unknown][], pattern: string, classify: boolean): { items: Item[]; empty: number } | undefined {
  const parts = pattern.split('[*]');
  if (parts.length === 1) return undefined;
  const first = fieldGlob(parts[0]!);
  const rest = parts.slice(1).map((part) => globToRegExp(part));
  const items: Item[] = [];
  const seen = new Set<string>();
  const ids = new Map<unknown, number>();
  let empty = 0;
  const visit = (array: unknown[], level: number) => {
    const key = `${ids.get(array) ?? ids.set(array, ids.size).get(array)!}@${level}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (array.length === 0) empty += 1;
    for (const element of array) {
      const matcher = rest[level]!;
      if (level === rest.length - 1) {
        const item: Item = { types: new Set(), kinds: new Set() };
        for (const [rel, node] of below(element)) {
          if (!matcher.test(rel)) continue;
          item.types.add(typeOf(node));
          item.kinds.add(typeof node === 'string' && classify ? valueClass(node) : typeOf(node));
        }
        items.push(item);
        continue;
      }
      let found = false;
      for (const [rel, node] of below(element)) {
        if (!Array.isArray(node) || !matcher.test(rel)) continue;
        found = true;
        visit(node, level + 1);
      }
      if (!found) items.push({ types: new Set(), kinds: new Set() });
    }
  };
  for (const [path, value] of roots) {
    for (const [rel, node] of below(value, path)) {
      if (Array.isArray(node) && first.test(rel.startsWith('.') ? rel.slice(1) : rel)) visit(node, 0);
    }
  }
  return { items, empty };
}

interface Tally {
  pushes: number;
  /** Pushes read item by item, of the pushes counted. */
  itemPushes: number;
  bad: number;
  total: number;
  /** Empty arrays that a path walked beside items of another array. */
  empty: number;
}

/** One tally for `types` and `classes`: pushes that walk no item count as whole pushes and add nothing to the item counts. */
function checkPath(
  selected: readonly Push[],
  path: string,
  listed: readonly string[],
  flat: (push: Push, matcher: RegExp) => string[],
  pick: (item: Item) => Set<string>,
  classify: boolean,
  evidence: Set<string>,
): string | undefined {
  const matcher = fieldGlob(path);
  const found = new Map<string, Tally>();
  for (const p of selected) {
    const read = path.includes('[*]') ? itemsAt(pushRootsOf(p.event), path, classify) : undefined;
    const items = read?.items ?? [];
    const byItem = items.length > 0;
    const readings = byItem ? items.map((item) => (pick(item).size === 0 ? ['absent'] : [...pick(item)].sort())) : [read === undefined ? flat(p, matcher) : ['absent']];
    const wrong = readings.filter((r) => r.some((k) => !listed.includes(k)));
    const empty = byItem && !listed.includes('absent') ? (read?.empty ?? 0) : 0;
    if (wrong.length === 0 && empty === 0) continue;
    evidence.add(p.id);
    const label = [...new Set([...wrong.flat().filter((k) => !listed.includes(k)), ...(empty > 0 ? ['absent'] : [])])].sort().join(' or ');
    const t = found.get(label) ?? found.set(label, { pushes: 0, itemPushes: 0, bad: 0, total: 0, empty: 0 }).get(label)!;
    t.pushes += 1;
    t.empty += empty;
    if (byItem) {
      t.itemPushes += 1;
      t.bad += wrong.length;
      t.total += readings.length;
    }
  }
  if (found.size === 0) return undefined;
  const text = [...found].map(([label, t]) => {
    const parts: string[] = [];
    if (t.itemPushes > 0) parts.push(`${t.bad} of ${plural(t.total, 'item')}`);
    if (t.empty > 0) parts.push(`${t.empty} empty ${t.empty === 1 ? 'array' : 'arrays'}`);
    if (t.itemPushes > 0 && t.pushes > t.itemPushes) parts.push(`${plural(t.pushes - t.itemPushes, 'push')} with no items`);
    return `${label} in ${plural(t.pushes, 'push')}${parts.length ? ` (${parts.join(', ')})` : ''}`;
  });
  return `${path} should be ${listed.join(' or ')}, found ${text.join(', ')}`;
}

/** Reads key paths, types and value classes only, so no message or evidence holds a pushed value. */
export function evaluatePushRule(rule: Rule, input: PushRuleInput): PushRuleOutcome {
  const sel = rule.dataLayer!;
  const matching: Push[] = input.pushes
    .map((e) => {
      const shape = pushShapeOf(e);
      return { id: e.id, event: e, t: e.t, shape, paths: withContainers(shape.paths) };
    })
    .filter((p) => p.shape.event === sel.event && (sel.kind === undefined || p.shape.kind === sel.kind) && (sel.frame === undefined || p.shape.frame === sel.frame));
  const selected = matching.filter((p) => input.inScope(p.t));
  const { where } = input;
  const qualifiers = [sel.kind, sel.frame && `${sel.frame} frame`].filter(Boolean);
  const subject = `"${sel.event}" push${qualifiers.length ? ` (${qualifiers.join(', ')})` : ''}`;
  const before = `${matching.length} before narrowing`;
  const matchers = (sel.has ?? []).map(fieldGlob);

  if (rule.kind === 'mustNot') {
    const offenders = matchers.length ? selected.filter((p) => matchers.some((m) => holdsPath(p, m))) : selected;
    const holding = sel.has ? ` holding any of ${sel.has.join(', ')}` : '';
    const found = offenders.length === 0 ? 'found none' : `found ${plural(offenders.length, 'push')}`;
    const pass = offenders.length === 0;
    const warn = pass && input.hookIncomplete;
    if (warn) {
      return {
        pass: false,
        evidence: [],
        message: `Expected no ${subject}${holding}${where}, found none (${before}), but the pushes could not all be read: the dataLayer hook is incomplete here, so a push may have been missed.`,
        severity: 'warn',
      };
    }
    return { pass, evidence: offenders.map((p) => p.id), message: `Expected no ${subject}${holding}${where}, ${found} (${before}).` };
  }

  if (sel.types) {
    const problems: string[] = [];
    const evidence = new Set<string>();
    for (const [path, listed] of Object.entries(sel.types)) {
      const problem = checkPath(selected, path, allowedOf(listed), typesAt, (item) => item.types, false, evidence);
      if (problem) problems.push(problem);
    }
    if (problems.length) {
      return { pass: false, evidence: [...evidence], message: `Expected every ${subject}${where} to have the types in dataLayer.types: ${problems.join('; ')} (${before}).` };
    }
  }

  if (sel.classes) {
    const problems: string[] = [];
    const evidence = new Set<string>();
    for (const p of selected) p.classes = pushClassesOf(p.event);
    for (const [path, listed] of Object.entries(sel.classes)) {
      const problem = checkPath(selected, path, listed, leafKindsAt, (item) => item.kinds, true, evidence);
      if (problem) problems.push(problem);
    }
    if (problems.length) {
      return { pass: false, evidence: [...evidence], message: `Expected every ${subject}${where} to have the value classes in dataLayer.classes: ${problems.join('; ')} (${before}).` };
    }
  }

  const holders = matchers.length ? selected.filter((p) => matchers.every((m) => holdsPath(p, m))) : selected;
  const count = rule.count ?? { op: '>=' as const, n: 1 };
  const pass = countHolds(count, holders.length);
  const typed = sel.types ? ` with types ${Object.entries(sel.types).map(([path, type]) => `${path}: ${allowedOf(type).join(' or ')}`).join(', ')}` : '';
  const classed = sel.classes ? ` with classes ${Object.entries(sel.classes).map(([path, list]) => `${path}: ${list.join(' or ')}`).join(', ')}` : '';
  const holding = `${sel.has ? ` holding ${sel.has.join(', ')}` : ''}${typed}${classed}`;
  const unseenPushCouldBreak = sel.types !== undefined || sel.classes !== undefined || count.op === '<=' || count.op === '<' || count.op === '=';
  if (pass && input.hookIncomplete && unseenPushCouldBreak) {
    return {
      pass: false,
      evidence: holders.map((p) => p.id),
      message: `Expected ${describeCount(count)} ${subject}${holding}${where}, found ${holders.length} of ${selected.length} (${before}), but the pushes could not all be read: the dataLayer hook is incomplete here, so a push may have been missed.`,
      severity: 'warn',
    };
  }
  return {
    pass,
    evidence: (pass ? holders : selected).map((p) => p.id),
    message: `Expected ${describeCount(count)} ${subject}${holding}${where}, found ${holders.length} of ${selected.length} (${before}).`,
  };
}
