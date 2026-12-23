import { NEVER_TRAPPED_NAMES, isDataLayerName, type CompiledPushMutation } from '@tagreeve/expect';
import { newId, pageTimeToEpoch, type DataLayerEvent, type DataLayerFrame, type EpochMs, type Id } from '@tagreeve/core';

export const DATALAYER_BINDING = '__tagreeveDataLayer';

export const DEFAULT_DATALAYER = 'dataLayer';

export const DATALAYER_TALLY = '__tagreeveTally';

/** The binding a hook reports changed pushes through, one call per push call that changed something. */
export const DATALAYER_MUTATED_BINDING = '__tagreeveMutated';

/** Names the hook's rule installer and counter. The key is per run, so page code has no fixed name to call. */
export interface MutationHook {
  key: string;
}

/**
 * A script that gives the hook of a document every rule so far. It returns 'installed' when the hook is there. Before the hook runs it
 * leaves the rules for the hook to take when it starts, so the two scripts work in either order. A later script holds more rules and wins.
 */
export function setMutationsScript(key: string, rules: readonly CompiledPushMutation[]): string {
  return `(() => {
  const key = ${JSON.stringify(key)};
  const rules = ${JSON.stringify(rules)};
  const slot = window[key];
  if (typeof slot === 'function') {
    slot(rules);
    return 'installed';
  }
  const held = slot !== null && typeof slot === 'object' && Array.isArray(slot.rules) ? slot.rules : [];
  if (rules.length >= held.length) Object.defineProperty(window, key, { value: { rules }, configurable: true });
  return 'held';
})()`;
}

export function hookedLayerNames(names: readonly string[] = []): string[] {
  return [...new Set([DEFAULT_DATALAYER, ...names.filter((name) => name !== DEFAULT_DATALAYER && isDataLayerName(name))])];
}

/**
 * Runs in every frame before page scripts. A layer may be created before or after this runs,
 * so its property is trapped and an existing array is hooked at once. `dataLayer` is always hooked,
 * then each of `names`.
 */
export function dataLayerInitScript(names: readonly string[] = [], mutation?: MutationHook): string {
  return `(() => {
  const binding = ${JSON.stringify(DATALAYER_BINDING)};
  const names = ${JSON.stringify(hookedLayerNames(names))};
  const unsafe = ${JSON.stringify(NEVER_TRAPPED_NAMES)};
  const MAX = 10000;
  const token = (() => {
    try {
      return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2);
    }
  })();
  const seq = {};
  const mutationKey = ${JSON.stringify(mutation?.key ?? null)};
  const mutatedBinding = ${JSON.stringify(DATALAYER_MUTATED_BINDING)};
  // Rules live here, never on a page global, so a page without the run's key cannot turn mutation on.
  let rules = [];
  if (mutationKey !== null) {
    const held = window[mutationKey];
    if (held !== null && typeof held === 'object' && Array.isArray(held.rules)) rules = held.rules;
    Object.defineProperty(window, mutationKey, {
      value: (next) => {
        if (Array.isArray(next) && next.length >= rules.length) rules = next;
      },
      configurable: true,
    });
  }
  // Items of the push call in progress, so a wrapper and the base push it ends in change a push once.
  const pending = new WeakSet();
  const NOT_ENTERED = { mine: [], changed: 0 };
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const isArgs = (value) => Object.prototype.toString.call(value) === '[object Arguments]';
  // A gtag command is an arguments object: it is not a plain push and is never changed.
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && !isArgs(value);
  // Every object the path reaches before its last key, over the items of each [*] segment.
  const parents = (root, path) => {
    let level = [root];
    for (const { key, each } of path.slice(0, -1)) {
      const next = [];
      for (const object of level) {
        if (!isObject(object) || !own(object, key)) continue;
        const value = object[key];
        if (each) {
          if (Array.isArray(value)) next.push(...value);
        } else next.push(value);
      }
      level = next;
    }
    return level.filter(isObject);
  };
  // Gives the object an own data key with the value, without running a setter. Says whether it holds the value now; a frozen or locked key is no change.
  const put = (parent, key, value) => {
    const current = Object.getOwnPropertyDescriptor(parent, key);
    if (current) {
      if (!('value' in current)) return false;
      if (current.configurable) Object.defineProperty(parent, key, { value });
      else if (current.writable) parent[key] = value;
      else return false;
    } else {
      if (!Object.isExtensible(parent)) return false;
      Object.defineProperty(parent, key, { value, writable: true, enumerable: true, configurable: true });
    }
    const now = Object.getOwnPropertyDescriptor(parent, key);
    return !!now && 'value' in now && Object.is(now.value, value);
  };
  // A path whose getter throws loses only its own operation: what earlier operations changed stays counted.
  const apply = (rule, item) => {
    let did = false;
    for (const { path, to } of rule.rename) {
      try {
        const key = path[path.length - 1].key;
        for (const parent of parents(item, path)) {
          const from = Object.getOwnPropertyDescriptor(parent, key);
          // Both keys stay as they were unless the source can go and the destination can take its value.
          if (key === to || !from || !from.configurable || !('value' in from)) continue;
          if (!put(parent, to, from.value)) continue;
          delete parent[key];
          did = true;
        }
      } catch {}
    }
    for (const path of rule.drop) {
      try {
        const key = path[path.length - 1].key;
        for (const parent of parents(item, path)) {
          if (own(parent, key) && delete parent[key]) did = true;
        }
      } catch {}
    }
    for (const { path, value } of rule.set) {
      try {
        const key = path[path.length - 1].key;
        for (const parent of parents(item, path)) {
          const current = Object.getOwnPropertyDescriptor(parent, key);
          if (current && 'value' in current && Object.is(current.value, value)) continue;
          if (put(parent, key, value)) did = true;
        }
      } catch {}
    }
    return did;
  };
  const countMutated = (n) => {
    try {
      const send = window[mutatedBinding];
      if (typeof send === 'function') Promise.resolve(send(n)).catch(() => {});
    } catch {}
  };
  // Changes the items of one push call that no outer wrapper of the same call has changed, and counts the ones it changed.
  // Page code can break iterators and make a getter throw, so every item is read by index and on its own, and nothing here throws into the push.
  const enter = (items) => {
    const mine = [];
    let changed = 0;
    try {
      if (rules.length === 0) return { mine, changed };
      for (let i = 0; i < items.length; i++) {
        try {
          const item = items[i];
          if (!isObject(item) || pending.has(item)) continue;
          pending.add(item);
          mine[mine.length] = item;
          let did = false;
          for (let r = 0; r < rules.length; r++) {
            try {
              const rule = rules[r];
              if (rule.event !== undefined && item.event !== rule.event) continue;
              if (apply(rule, item)) did = true;
            } catch {}
          }
          if (did) changed++;
        } catch {}
      }
    } catch {}
    if (changed > 0) countMutated(changed);
    return { mine, changed };
  };
  const leave = (mine) => {
    try {
      for (let i = 0; i < mine.length; i++) pending.delete(mine[i]);
    } catch {}
  };
  const clock = () => performance.timeOrigin + performance.now();
  const plain = (k, v) => (typeof v === 'function' || v instanceof Node ? undefined : v);
  // Keeps the top levels, so the event name and ids survive a large push. Deeper values become a marker.
  const shrink = (value, depth, max) => {
    if (typeof value === 'string') return value.length > 500 ? value.slice(0, 500) : value;
    if (typeof value !== 'object' || value === null || value instanceof Node) return value;
    if (depth >= max) return '[truncated]';
    if (Array.isArray(value)) return value.map((item) => shrink(item, depth + 1, max));
    const out = {};
    for (const key of Object.keys(value)) out[key] = shrink(value[key], depth + 1, max);
    return out;
  };
  const safe = (args) => {
    try {
      const text = JSON.stringify(args, plain);
      if (text.length <= MAX) return text;
      for (const max of [6, 4, 3, 2]) {
        const smaller = JSON.stringify(shrink(args, 0, max), plain);
        if (smaller.length <= MAX) return smaller;
      }
      return JSON.stringify(['[truncated]']);
    } catch {
      return JSON.stringify(['[unserializable]']);
    }
  };
  const post = (payload) => {
    try {
      const send = window[binding];
      if (typeof send !== 'function') return false;
      Promise.resolve(send(payload)).catch(() => {});
      return true;
    } catch {
      return false;
    }
  };
  const argsOf = (item) => safe(isArgs(item) ? Array.from(item) : [item]);
  const stampOf = (item) => {
    try {
      const id = item !== null && typeof item === 'object' ? item['gtm.uniqueEventId'] : undefined;
      return typeof id === 'number' ? id : undefined;
    } catch {
      return undefined;
    }
  };
  const defer = queueMicrotask;
  const callIt = Reflect.apply;
  // Nothing here may throw into page code, so every entry point swallows its errors.
  const guarded = (fn) => (...a) => {
    try {
      return fn(...a);
    } catch {
      return undefined;
    }
  };
  const hooks = new WeakMap();
  const wrappers = new WeakMap();
  // In a run with a mutatePushes step, page code always gets a push that changes its items first, so a wrapper it adds around it, such as GTM's, reads the changed ones, also through a reference it kept from before the step.
  const mutating = (fn) => {
    if (typeof fn !== 'function') return fn;
    let wrapper = wrappers.get(fn);
    if (!wrapper) {
      // A proxy passes the page's own properties on the function through, so a marker a consumer's installer left on it still reads true.
      wrapper = new Proxy(fn, {
        apply(target, thisArg, items) {
          const entered = enter(items);
          try {
            return callIt(target, thisArg, items);
          } finally {
            leave(entered.mine);
          }
        },
      });
      wrappers.set(fn, wrapper);
    }
    return wrapper;
  };
  let reading = false;
  // Page code always sees the function it assigned to push last. Only items appended at the end are recorded:
  // through the base push, which wrappers save and call through, or by length growth for pushes that skip it.
  const hook = (layer, layerName) => {
    if (!Array.isArray(layer)) return;
    const existing = hooks.get(layer);
    if (existing) return existing;
    // Another frame's hook owns this array; a second one would replace the page's push and record twice.
    if (Object.prototype.hasOwnProperty.call(layer, '__tagreeveHooked')) return;
    try {
      Object.defineProperty(layer, '__tagreeveHooked', { value: true });
    } catch {}
    const info = { a: (seq[layerName] = (seq[layerName] || 0) + 1), posted: 0 };
    let known = 0;
    let prefix = [];
    let queued = false;
    const intact = (length) => {
      try {
        if (length < known) return false;
        for (let i = 0; i < known; i++) if (!Object.is(layer[i], prefix[i])) return false;
        return true;
      } catch {
        return false;
      }
    };
    const resync = (length) => {
      known = length;
      prefix = new Array(length);
      try {
        for (let i = 0; i < length; i++) prefix[i] = layer[i];
      } catch {}
    };
    // A changed slot before the known length means an in-place edit (unshift, splice, sort, shrink): record nothing.
    const fresh = (trusted) => {
      const length = layer.length;
      if (!trusted && !intact(length)) {
        resync(length);
        return [];
      }
      const added = [];
      for (let i = known; i < length; i++) {
        try {
          const present = i in layer;
          const item = layer[i];
          prefix[i] = item;
          if (present) added.push(item);
        } catch {
          prefix[i] = undefined;
        }
      }
      known = length;
      return added;
    };
    // The id is read in a microtask, so an id a wrapper sets after the push returned is picked up.
    const report = (added, t) => {
      const items = [];
      for (const item of added) {
        try {
          items.push({ item, args: argsOf(item) });
        } catch {}
      }
      if (items.length === 0) return;
      info.posted += items.length;
      const at = t === undefined ? clock() : t;
      defer(guarded(() => {
        for (const { item, args } of items) {
          const payload = { t: at, args, uid: stampOf(item), d: token, a: info.a };
          if (layerName !== 'dataLayer') payload.layer = layerName;
          if (!post(payload)) info.posted -= 1;
        }
      }));
    };
    const sync = guarded(() => {
      queued = false;
      report(fresh(false));
    });
    const schedule = guarded(() => {
      if (queued) return;
      queued = true;
      defer(sync);
    });
    const base = Object.prototype.hasOwnProperty.call(layer, 'push') ? Array.prototype.push : layer.push;
    const own = Object.getOwnPropertyDescriptor(layer, 'push');
    const record = function (...items) {
      let t;
      let synced = false;
      try {
        if (this === layer) {
          if (layer.length !== known) sync();
          synced = layer.length === known;
          t = clock();
        }
      } catch {}
      const entered = mutationKey === null ? NOT_ENTERED : enter(items);
      try {
        return callIt(base, this, items);
      } finally {
        if (entered !== NOT_ENTERED) leave(entered.mine);
        try {
          if (this === layer) report(fresh(synced), t);
        } catch {}
      }
    };
    let assigned = own && 'value' in own ? own.value : record;
    const state = { info, name: layerName, sync, schedule };
    hooks.set(layer, state);
    // A push accessor the page defined stays in place; the growth check still records.
    const foreign = own && !('value' in own);
    try {
      if (!foreign) Object.defineProperty(layer, 'push', {
        configurable: true,
        enumerable: false,
        get: guarded(() => {
          schedule();
          return mutationKey === null ? assigned : mutating(assigned);
        }),
        set: guarded((fn) => {
          assigned = fn;
          schedule();
        }),
      });
    } catch {}
    try {
      report(fresh(false));
    } catch {}
    return state;
  };
  const current = {};
  const syncAll = guarded(() => {
    for (const name of names) {
      const state = hooks.get(current[name]);
      if (state) state.sync();
    }
  });
  for (const event of ['DOMContentLoaded', 'load', 'pagehide']) {
    try {
      addEventListener(event, syncAll);
    } catch {}
  }
  const trappable = (name) => {
    if (unsafe.includes(name)) return false;
    const found = Object.getOwnPropertyDescriptor(window, name);
    if (!found) return !(name in window);
    return found.configurable === true && 'value' in found && Array.isArray(found.value);
  };
  const untrapped = [];
  for (const name of names) {
    if (!trappable(name)) {
      untrapped.push(name);
      continue;
    }
    current[name] = window[name];
    try {
      hook(current[name], name);
    } catch {}
    Object.defineProperty(window, name, {
      configurable: true,
      enumerable: true,
      get: () => {
        try {
          if (!reading) {
            const state = hooks.get(current[name]);
            if (state) state.schedule();
          }
        } catch {}
        return current[name];
      },
      set: (value) => {
        const previous = current[name];
        current[name] = value;
        try {
          const old = hooks.get(previous);
          if (old) old.sync();
          if (old && name === 'dataLayer' && Array.isArray(value) && value !== previous) post({ t: clock(), args: '[]', reassigned: true });
          hook(value, name);
        } catch {}
      },
    });
  }
  // Text, so page code cannot change the answer by replacing an Array method.
  const untrappedText = JSON.stringify(untrapped);
  Object.defineProperty(window, ${JSON.stringify(DATALAYER_TALLY)}, {
    value: () => {
      const arrays = [];
      // Page code can break Set or the array iterator; the untrapped list must still come back.
      try {
        const seen = new Set();
        for (const name of names) {
          try {
            let layer;
            reading = true;
            try {
              layer = window[name];
            } finally {
              reading = false;
            }
            if (!Array.isArray(layer) || seen.has(layer)) continue;
            seen.add(layer);
            const state = hooks.get(layer);
            // Another frame's hook owns it and that frame counts it.
            if (!state && Object.prototype.hasOwnProperty.call(layer, '__tagreeveHooked')) continue;
            if (state) state.sync();
            arrays.push({ layer: state ? state.name : name, a: state ? state.info.a : null, length: layer.length, posted: state ? state.info.posted : 0 });
          } catch {}
        }
      } catch {}
      return { d: token, arrays, untrapped: untrappedText };
    },
  });
})();`;
}

export interface DataLayerPayload {
  t: number;
  args: string;
  layer?: string;
  d?: string;
  a?: number;
  /** `gtm.uniqueEventId`, read after the push returned. */
  uid?: number;
  /** The page replaced `window.dataLayer` with another array. */
  reassigned?: true;
}

function isConsentCommand(args: unknown[]): boolean {
  return args[0] === 'consent' && (args[1] === 'default' || args[1] === 'update');
}

function eventName(args: unknown[]): string | null {
  if (args[0] === 'event' && typeof args[1] === 'string') return args[1];
  const first = args[0];
  if (typeof first === 'object' && first !== null && !Array.isArray(first)) {
    const name = (first as Record<string, unknown>).event;
    return typeof name === 'string' ? name : null;
  }
  return null;
}

function uniqueEventId(args: unknown[]): number | null {
  const first = args[0];
  if (typeof first !== 'object' || first === null) return null;
  const id = (first as Record<string, unknown>)['gtm.uniqueEventId'];
  return typeof id === 'number' ? id : null;
}

/** Turns a binding payload into a record. `offset` converts the page clock to the shared clock. */
export function dataLayerEventFromPayload(
  payload: DataLayerPayload,
  runId: Id<'run'>,
  offset: number,
  frame: DataLayerFrame,
): DataLayerEvent | undefined {
  let args: unknown;
  try {
    args = JSON.parse(payload.args);
  } catch {
    return undefined;
  }
  if (!Array.isArray(args) || typeof payload.t !== 'number' || payload.reassigned) return undefined;
  const t: EpochMs = pageTimeToEpoch(payload.t, offset);
  return {
    type: 'dataLayerEvent',
    id: newId('dataLayerEvent'),
    runId,
    stepId: null,
    t,
    event: eventName(args),
    gtmUniqueEventId: typeof payload.uid === 'number' ? payload.uid : uniqueEventId(args),
    args,
    isConsentCommand: isConsentCommand(args),
    frame: { main: frame.main, n: frame.n },
    ...(isDataLayerName(payload.layer) && payload.layer !== DEFAULT_DATALAYER ? { layer: payload.layer } : {}),
  };
}
