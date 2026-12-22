/** A scalar a `mutatePushes` `set` writes. */
export type PushScalar = string | number | boolean | null;

/** What a `mutatePushes` step changes in a matching push, as the scenario wrote it. */
export interface PushMutation {
  /** Matches the push whose `event` equals it. Without it every object push matches. */
  event?: string;
  /** Path to a key and the key name it gets instead. */
  rename?: Record<string, string>;
  /** Paths of keys to remove. */
  drop?: string[];
  /** Path to a key and the value it gets. The key is added when absent. */
  set?: Record<string, PushScalar>;
}

export interface PushPathSegment {
  key: string;
  /** The key holds an array and the rest of the path applies to every item of it. */
  each: boolean;
}

const SEGMENT = /^([A-Za-z_$][\w$-]*)(\[\*\])?$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Reads a path such as `ecommerce.items[*].item_id`. A key is letters, digits, `_`, `$` and `-`, and `[*]` follows a key that holds an array.
 * The last segment is a key, never `[*]`, so a step changes values and keys and never the items of a list.
 */
export function parsePushPath(text: string): PushPathSegment[] | string {
  const segments: PushPathSegment[] = [];
  for (const part of text.split('.')) {
    const match = SEGMENT.exec(part);
    if (!match) return 'is not a path such as ecommerce.items[*].item_id: keys of letters, digits, _, $ and -, joined by dots';
    if (UNSAFE_KEYS.has(match[1]!)) return 'has a key that cannot be used in a path';
    segments.push({ key: match[1]!, each: match[2] !== undefined });
  }
  if (segments.at(-1)!.each) return 'ends in [*]; name the key of each item';
  return segments;
}

export function isPushKeyName(text: string): boolean {
  const match = SEGMENT.exec(text);
  return match !== null && match[2] === undefined && !UNSAFE_KEYS.has(match[1]!);
}

/** The form the hook reads: every path split into segments. */
export interface CompiledPushMutation {
  event?: string;
  rename: { path: PushPathSegment[]; to: string }[];
  drop: PushPathSegment[][];
  set: { path: PushPathSegment[]; value: PushScalar }[];
}

/** Compiles a mutation the scenario parser accepted. Throws on a path it would have refused. */
export function compilePushMutation(mutation: PushMutation): CompiledPushMutation {
  const path = (text: string): PushPathSegment[] => {
    const parsed = parsePushPath(text);
    if (typeof parsed === 'string') throw new Error(parsed);
    return parsed;
  };
  return {
    ...(mutation.event === undefined ? {} : { event: mutation.event }),
    rename: Object.entries(mutation.rename ?? {}).map(([from, to]) => ({ path: path(from), to })),
    drop: (mutation.drop ?? []).map(path),
    set: Object.entries(mutation.set ?? {}).map(([at, value]) => ({ path: path(at), value })),
  };
}
