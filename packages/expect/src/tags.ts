import { globToRegExp, valueKinds, type GtmOverrideTag, type ResultNote, type TagReport } from '@tagreeve/core';
import { isValueSegment, OTHER_NAME } from '@tagreeve/decoders';
import { countHolds, describeCount, type Rule } from './scenario.ts';

export const TAG_REPORTER_HINT = 'tagreeve template web --json';
export const SERVER_TAG_REPORTER_HINT = 'tagreeve template server --json';

const MAX_LISTED = 5;
const STATUS_WORD = /^[a-z_]{1,20}$/;
const ID_WORD = /^[\w.-]{1,40}$/;

export interface ExpectedTags {
  container: string;
  tags: readonly GtmOverrideTag[];
}

export interface TagRuleOutcome {
  pass: boolean;
  evidence: string[];
  message: string;
  note?: ResultNote;
}

export interface TagRuleInput {
  reports: readonly TagReport[];
  expected: ExpectedTags | undefined;
  /** Reports before this time are ignored. */
  window?: { at: number; text: string };
  /** The run had a server container that ran without error, or the stand-in. */
  serverContainerRan?: boolean;
  /** The container ran and no browser request to `serverHosts` was routed to it. */
  serverContainerIdle?: boolean;
  /** The run is a reject consent cell. */
  rejectCell?: boolean;
}

export const SERVER_CONTAINER_IDLE_MESSAGE = 'cannot evaluate: no request reached the server container';
export const REJECT_CELL_SENTENCE = 'A reject cell may send nothing by design.';

const COARSE_SEPARATORS = /[\s/=:?&#|,;]+/;
const NAME_SEPARATORS = /[\s/=:?&#|,;._+()[\]{}<>'"`]+/;
const ALNUM_RUNS = /[^A-Za-z0-9]+/;

/** A tag name may hold spaces and path or query text, so it is checked part by part. A name that holds an email, a phone or a value-like part reads `(other)`. */
export function maskTagName(name: string): string {
  const kinds = valueKinds(name);
  if (kinds.has('email') || kinds.has('phone')) return OTHER_NAME;
  return [...name.split(COARSE_SEPARATORS), ...name.split(NAME_SEPARATORS), ...name.split(ALNUM_RUNS)].some((part) => isValueSegment(part)) ? OTHER_NAME : name;
}

export function maskTagId(id: string): string {
  return ID_WORD.test(id) ? id : OTHER_NAME;
}

function maskStatus(status: string): string {
  return STATUS_WORD.test(status) ? status : OTHER_NAME;
}

/** The name in the report, else the one in `expectedTags` for that container. */
function nameOf(report: TagReport, tag: { id: string; name: string | null }, expected: ExpectedTags | undefined): { name: string; from: 'report' | 'expectedTags' } | undefined {
  if (tag.name) return { name: tag.name, from: 'report' };
  const named = report.container === expected?.container ? expected.tags.find((t) => t.id === tag.id)?.name : undefined;
  return named ? { name: named, from: 'expectedTags' } : undefined;
}

export const tagLabel = (id: string, name: string | null | undefined): string => (name ? `${maskTagId(id)} ${maskTagName(name)}` : maskTagId(id));

/** The expected tags the run's GTM override names, or undefined without an override. */
export function expectedTagsOf(run: { gtmOverride?: { container: string; expectedTags: readonly GtmOverrideTag[] } | null } | undefined): ExpectedTags | undefined {
  const override = run?.gtmOverride;
  return override ? { container: override.container, tags: override.expectedTags } : undefined;
}

/** The first `max` items joined by commas, then `and N more`. */
export function listWithMore(items: readonly string[], max: number): string {
  return items.length > max ? `${items.slice(0, max).join(', ')} and ${items.length - max} more` : items.join(', ');
}

function listLabels(labels: string[]): string {
  return listWithMore(labels, MAX_LISTED);
}

/** Reads tag reports only. The evidence is the `tag_` record IDs of the reports that hold a match. */
export function evaluateTagRule(rule: Rule, input: TagRuleInput): TagRuleOutcome {
  const selector = rule.tag!;
  const reports = input.reports.filter((r) => (!selector.container || r.container === selector.container) && (!selector.side || r.side === selector.side));
  if (reports.length === 0) {
    const from = selector.container ?? 'any container';
    if (selector.side === 'server' && input.serverContainerIdle)
      return {
        pass: false,
        evidence: [],
        message: `${SERVER_CONTAINER_IDLE_MESSAGE}, so there is no tag report from ${from} on the server side. Check that options.serverHosts names the host the site sends to.${input.rejectCell ? ` ${REJECT_CELL_SENTENCE}` : ''}`,
        note: 'noServerTagReports',
      };
    if (selector.side === 'server' && input.serverContainerRan)
      return {
        pass: false,
        evidence: [],
        message: `cannot evaluate: the server container ran and sent no tag report from ${from} on the server side. The likely cause is a config that serves the published version, not the workspace preview.`,
        note: 'noServerTagReports',
      };
    return { pass: false, evidence: [], message: `cannot evaluate: no tag report from ${from}${selector.side ? ` on the ${selector.side} side` : ''}.`, note: selector.side === 'server' ? 'noServerTagReports' : 'noTagReports' };
  }

  const narrowed: string[] = [];
  let kept = reports;
  if (selector.event) {
    const event = globToRegExp(selector.event);
    kept = kept.filter((r) => event.test(r.event));
    narrowed.push(`for event ${maskTagName(selector.event)}`);
  }
  if (input.window) {
    const { at, text } = input.window;
    kept = kept.filter((r) => r.t >= at);
    narrowed.push(text);
  }
  const statuses = selector.status && new Set(selector.status);
  const byName = selector.name ? globToRegExp(selector.name) : undefined;
  // A glob of only `*` matches any name, so an entry with no name counts too.
  const anyName = selector.name !== undefined && /^\*+$/.test(selector.name);

  const matches: { report: TagReport; id: string; name: string | null }[] = [];
  const unknown = new Set<string>();
  let unknownEntries = 0;
  for (const report of kept)
    for (const tag of report.tags) {
      if (statuses && !statuses.has(tag.status)) continue;
      if (byName) {
        const named = nameOf(report, tag, input.expected);
        if (!named && anyName) matches.push({ report, id: tag.id, name: null });
        else if (!named) {
          unknown.add(report.id);
          unknownEntries += 1;
        } else if (byName.test(named.name)) matches.push({ report, id: tag.id, name: named.name });
      } else if (tag.id === selector.id) matches.push({ report, id: tag.id, name: nameOf(report, tag, input.expected)?.name ?? null });
    }

  const want = rule.kind === 'must' ? (rule.count ?? { op: '>=' as const, n: 1 }) : { op: '=' as const, n: 0 };
  const verdicts = new Set(Array.from({ length: unknownEntries + 1 }, (_, k) => countHolds(want, matches.length + k)));
  if (verdicts.size > 1) {
    return {
      pass: false,
      evidence: [...unknown],
      message: `cannot evaluate: ${unknownEntries} tag entr${unknownEntries === 1 ? 'y has' : 'ies have'} no name in the report or in expectedTags.`,
      note: 'tagNameUnknown',
    };
  }

  const where = narrowed.length ? ` ${narrowed.join(', ')}` : '';
  const evidence = [...new Set(matches.map((m) => m.report.id))];
  const labels = [...new Set(matches.map((m) => tagLabel(m.id, m.name)))];
  const found = matches.length
    ? `found ${matches.length} matching tag entr${matches.length === 1 ? 'y' : 'ies'} in ${evidence.length} report${evidence.length === 1 ? '' : 's'} (${listLabels(labels)})`
    : 'found none';
  const expected = rule.kind === 'must' ? `Expected ${describeCount(want)} matching tag entries${where}` : `Expected no matching tag entries${where}`;
  return { pass: countHolds(want, matches.length), evidence, message: `${expected}, ${found}.` };
}

export interface FiredTag {
  id: string;
  name: string | null;
  nameFrom: 'report' | 'expectedTags' | null;
  /** The number of tag entries, over all reports. */
  count: number;
  statuses: Record<string, number>;
}

export type TagSide = TagReport['side'];

/** A web entry is keyed by the container ID, a server entry by `<container>/server`. */
export type TagsContainerSummary =
  | { reports: number; fired: FiredTag[]; notFired: { id: string; name: string | null }[] | null; side: TagSide }
  | { reports: 0; hint: string; side: 'web' };

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id, 'en', { numeric: true });

export const tagsKey = (container: string, side: TagSide): string => (side === 'server' ? `${container}/server` : container);

/** Counts, IDs and masked names. `notFired` is set only for the web entry of the override container that sent a web report. */
export function summarizeTags(reports: readonly TagReport[], expected: ExpectedTags | undefined): Record<string, TagsContainerSummary> | undefined {
  const out: Record<string, TagsContainerSummary> = {};
  const containers = [...new Set(reports.map((r) => r.container))].sort();
  for (const container of containers)
    for (const side of ['web', 'server'] as const) {
      const own = reports.filter((r) => r.container === container && (r.side === 'server') === (side === 'server'));
      if (own.length === 0) continue;
      const fired = new Map<string, FiredTag>();
      for (const report of own)
        for (const tag of report.tags) {
          const entry = fired.get(tag.id) ?? { id: maskTagId(tag.id), name: null, nameFrom: null, count: 0, statuses: {} };
          const named = nameOf(report, tag, expected);
          if (named && (entry.nameFrom === null || (entry.nameFrom === 'expectedTags' && named.from === 'report'))) {
            entry.name = maskTagName(named.name);
            entry.nameFrom = named.from;
          }
          entry.count += 1;
          const status = maskStatus(tag.status);
          entry.statuses[status] = (entry.statuses[status] ?? 0) + 1;
          fired.set(tag.id, entry);
        }
      let notFired: { id: string; name: string | null }[] | null = null;
      if (side === 'web' && expected?.container === container) {
        const seen = new Set(own.flatMap((r) => r.tags.map((t) => t.id)));
        notFired = expected.tags
          .filter((t) => !seen.has(t.id))
          .map((t) => ({ id: maskTagId(t.id), name: t.name ? maskTagName(t.name) : null }))
          .sort(byId);
      }
      out[tagsKey(container, side)] = { reports: own.length, fired: [...fired.values()].sort(byId), notFired, side };
    }
  if (expected && !(expected.container in out)) out[expected.container] = { reports: 0, hint: TAG_REPORTER_HINT, side: 'web' };
  return Object.keys(out).length ? out : undefined;
}
