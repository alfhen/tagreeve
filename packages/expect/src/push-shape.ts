import { argumentsListOf, consentCommandOf, type DataLayerEvent, type Step } from '@tagreeve/core';
import { valueClass, type ValueClass } from './value-class.ts';
import { guardFieldName, isValueSegment, OTHER_NAME } from '@tagreeve/decoders';

export const PUSH_FRAME_KINDS = ['main', 'embedded', 'unknown'] as const;
export type PushFrameKind = (typeof PUSH_FRAME_KINDS)[number];

export interface PushPath {
  path: string;
  types: string[];
  classes?: ValueClass[];
}

export type PushKind = 'gtag' | 'object';

export interface PushShape {
  event: string;
  kind: PushKind;
  frame: PushFrameKind;
  count: number;
  paths: PushPath[];
  ids: string[];
}

/** The masked shape of the pushes of one consent epoch, event, push kind and frame kind. Holds no value and no count. */
export interface PushGroup {
  epoch: string;
  event: string;
  /** Absent in a baseline saved by 0.6.0-rc.2. */
  kind?: PushKind;
  frame: PushFrameKind;
  paths: PushPath[];
}

export interface StepPushShapes {
  step: string;
  events: PushShape[];
}

export interface PushShapes {
  pushes: number;
  steps: StepPushShapes[];
}

export const NO_EVENT = '(no event)';
const NO_STEP = '(no step)';
const EVENT_CHARS = /^[A-Za-z0-9_.:-]+$/;
const MAX_DEPTH = 8;
const MAX_PATHS = 200;
interface Limits {
  paths: number;
  depth: number;
}

const SHAPE_LIMITS: Limits = { paths: MAX_PATHS, depth: MAX_DEPTH };
const NO_LIMITS: Limits = { paths: Infinity, depth: Infinity };
const GTAG_COMMANDS = new Set(['config', 'consent', 'event', 'get', 'js', 'set']);
const GTAG_OTHER = 'gtag (other)';

export const PUSH_KINDS: readonly PushKind[] = ['gtag', 'object'];
export const PUSH_TYPES = ['string', 'number', 'boolean', 'null', 'object', 'array'] as const;
export const MAX_PUSH_PATH = 128;

/** What is wrong with a path written in a rule, or undefined. A path is a masked path as `pushShapes` prints it, with `*` globs and a leading `**.`. */
export function pathProblem(path: string): string | undefined {
  if (/\[\d+\]/.test(path)) return 'has a numbered index, write [*] for any item, as the --json push shapes show it';
  if (path.length > MAX_PUSH_PATH) return `is at most ${MAX_PUSH_PATH} characters`;
  const plain = path.startsWith('**.') ? path.slice(3) : path;
  if (plain === '') return 'must be a key path such as ecommerce.value';
  // A `*` glob stands for name characters, so it is checked as a plain letter.
  const reading = (s: string) => s.replace(/\[\*\]/g, '').replace(/\*/g, 'x');
  const unsafe = guardFieldName(reading(plain)) !== reading(plain) || plain.split('.').some((s) => reading(s) === '' || guardFieldName(reading(s)) !== reading(s) || isValueSegment(reading(s)));
  return unsafe ? 'must be a key path as the --json push shapes show it, and this one reads like a value' : undefined;
}

/** True when `name` is an event label as `pushShapes` prints it: a plain event name, a command label or `(no event)`. */
export function isEventLabel(name: string): boolean {
  return (name !== OTHER_NAME && safeName(name) === name) || name === NO_EVENT || /^(?:consent [a-z_]+|gtag (?:config|consent|event|get|js|set))$/.test(name);
}

function safeName(name: string): string {
  return EVENT_CHARS.test(name) && !isValueSegment(name) && guardFieldName(name) === name ? name : OTHER_NAME;
}

export function safeKey(key: string): string {
  return guardFieldName(key) === key && !isValueSegment(key) ? key : OTHER_NAME;
}

export function typeOf(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  return Array.isArray(value) ? 'array' : typeof value;
}

function walk(value: unknown, path: string, depth: number, out: Map<string, Set<string>>, limits: Limits, classes?: Map<string, Set<ValueClass>>): void {
  const children: [string, unknown][] =
    typeof value !== 'object' || value === null ? [] : Array.isArray(value) ? value.map((v) => ['[*]', v]) : Object.entries(value);
  if (children.length === 0 || depth >= limits.depth) {
    if (path === '' || (!out.has(path) && out.size >= limits.paths)) return;
    (out.get(path) ?? out.set(path, new Set()).get(path)!).add(typeOf(value));
    if (typeof value === 'string' && classes) (classes.get(path) ?? classes.set(path, new Set()).get(path)!).add(valueClass(value));
    return;
  }
  for (const [key, child] of children) {
    walk(child, key === '[*]' ? `${path}[*]` : path === '' ? safeKey(key) : `${path}.${safeKey(key)}`, depth + 1, out, limits, classes);
  }
}

function startsWithString(args: unknown[]): args is [string, ...unknown[]] {
  return typeof args[0] === 'string';
}

interface Command {
  list: [string, ...unknown[]];
  fromObject: boolean;
}

function commandOf(e: DataLayerEvent): Command | undefined {
  if (startsWithString(e.args)) return { list: e.args, fromObject: false };
  const list = argumentsListOf(e.args);
  return list !== undefined && startsWithString(list) ? { list, fromObject: true } : undefined;
}

function isObjectConsent(command: Command | undefined): boolean {
  return command?.fromObject === true && consentCommandOf(command.list) !== undefined;
}

function commandLabel(command: Command): string {
  const [name, second] = command.list;
  if (command.fromObject && typeof second === 'string') {
    if (isObjectConsent(command)) return `consent ${second}`;
    if (name === 'event') return safeName(second);
  }
  return GTAG_COMMANDS.has(name) ? `gtag ${name}` : GTAG_OTHER;
}

function eventLabel(e: DataLayerEvent, command: Command | undefined): string {
  if (e.isConsentCommand) return `consent ${String(e.args[1])}`;
  if (e.event !== null) return safeName(e.event);
  return command === undefined ? NO_EVENT : commandLabel(command);
}

export type LabelKind = 'consent' | 'gtag' | 'event';

/** Which form an event label has. A consent or gtag label is a command, not a page event name. */
export function labelKind(label: string): LabelKind {
  return label.startsWith('consent ') ? 'consent' : label.startsWith('gtag ') ? 'gtag' : 'event';
}

function frameKind(e: DataLayerEvent): PushFrameKind {
  return e.frame === undefined ? 'unknown' : e.frame.main ? 'main' : 'embedded';
}

// gtm.* pushes are counts only, and a consent command keeps its signal names without the granted or denied values.
/** The values of one push that its shape walks, each with the path it starts at. */
export function pushRootsOf(e: DataLayerEvent, command: Command | undefined = commandOf(e)): [string, unknown][] {
  if (e.event?.startsWith('gtm.')) return [];
  if (command?.fromObject && command.list[0] === 'event' && typeof command.list[1] === 'string' && command.list[1].startsWith('gtm.')) return [];
  if (e.isConsentCommand || isObjectConsent(command)) {
    const signals = (command?.fromObject ? command.list : e.args)[2];
    return typeof signals === 'object' && signals !== null ? Object.entries(signals).map(([name, value]) => [safeKey(name), value]) : [];
  }
  if (command !== undefined) return command.list.slice(command.list[0] === 'set' ? 1 : 2).map((arg) => ['', arg]);
  return e.args.map((arg) => ['', arg]);
}

function collectPaths(e: DataLayerEvent, command: Command | undefined, into: Map<string, Set<string>>, limits: Limits, classes?: Map<string, Set<ValueClass>>): void {
  for (const [path, value] of pushRootsOf(e, command)) walk(value, path, 0, into, limits, classes);
}

export interface PushDescription {
  event: string;
  kind: PushKind;
  frame: PushFrameKind;
  /** Each key path of the push with the types found there. */
  paths: Map<string, Set<string>>;
}

/** The shape of one push, built as `pushShapes` builds a group. */
export function pushShapeOf(e: DataLayerEvent): PushDescription {
  const command = commandOf(e);
  const paths = new Map<string, Set<string>>();
  collectPaths(e, command, paths, NO_LIMITS);
  return { event: eventLabel(e, command), kind: command === undefined ? 'object' : 'gtag', frame: frameKind(e), paths };
}

/** The value classes of the string leaves of one push by path, read with the walker `pushShapeOf` uses. Separate from it so a rule without `classes` never classifies a string. */
export function pushClassesOf(e: DataLayerEvent): Map<string, Set<ValueClass>> {
  const classes = new Map<string, Set<ValueClass>>();
  collectPaths(e, commandOf(e), new Map(), NO_LIMITS, classes);
  return classes;
}

/** Shapes of the pushes per step, event name, push kind and frame: key paths, types and string value classes. No value is read into the result, and a key or event name that looks like a value reads `(other)`. */
export function pushShapes(records: { steps?: readonly Step[]; dataLayerEvents: readonly DataLayerEvent[] }): PushShapes {
  const labels = new Map((records.steps ?? []).map((s) => [s.id as string, s.label]));
  const steps = new Map<string, Map<string, { shape: PushShape; types: Map<string, Set<string>>; classes: Map<string, Set<ValueClass>> }>>();
  for (const e of records.dataLayerEvents) {
    const step = e.stepId === null ? NO_STEP : (labels.get(e.stepId) ?? NO_STEP);
    const command = commandOf(e);
    const event = eventLabel(e, command);
    const kind: PushKind = command === undefined ? 'object' : 'gtag';
    const frame = frameKind(e);
    const groups = steps.get(step) ?? steps.set(step, new Map()).get(step)!;
    const key = JSON.stringify([event, kind, frame]);
    const group = groups.get(key) ?? groups.set(key, { shape: { event, kind, frame, count: 0, paths: [], ids: [] }, types: new Map(), classes: new Map() }).get(key)!;
    group.shape.count += 1;
    group.shape.ids.push(e.id);
    collectPaths(e, command, group.types, SHAPE_LIMITS, group.classes);
  }
  return {
    pushes: records.dataLayerEvents.length,
    steps: [...steps].map(([step, groups]) => ({
      step,
      events: [...groups.values()].map(({ shape, types, classes }) => ({
        ...shape,
        paths: [...types].map(([path, set]) => ({ path, types: [...set].sort(), ...(classes.has(path) ? { classes: [...classes.get(path)!].sort() } : {}) })),
      })),
    })),
  };
}
