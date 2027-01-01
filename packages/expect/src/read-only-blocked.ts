import type { Flag } from '@tagreeve/core';

export function parseReadOnlyBlockedFlag(flag: Flag): { count: number; label: string } {
  const match = /^Read-only mode blocked (\d+) (?:request\(s\):|redirect\(s\) to) (\S+) (\S+?)(?: \(readOnlyAllow|\. Nothing was sent\.)/.exec(flag.detail);
  const count = Number(/^Read-only mode blocked (\d+) /.exec(flag.detail)?.[1] ?? 1) || 1;
  return { count, label: match ? `${match[3]} ${match[2]}` : '(location unavailable)' };
}

export function readOnlyBlocked(flags: readonly Flag[]): { pass: boolean; evidence: string[]; message: string } {
  const groups = new Map<string, number>();
  const evidence: string[] = [];
  let total = 0;
  for (const flag of flags) {
    if (flag.kind !== 'readOnlyBlocked') continue;
    const { count, label } = parseReadOnlyBlockedFlag(flag);
    total += count;
    groups.set(label, (groups.get(label) ?? 0) + count);
    evidence.push(flag.id, ...flag.recordIds);
  }
  if (!total) return { pass: true, evidence: [], message: 'No write was blocked.' };
  const clauses = [...groups].map(([label, count]) => `${label} x${count}`);
  const more = clauses.length > 10 ? `, and ${clauses.length - 10} more` : '';
  return { pass: false, evidence, message: `${total} write${total === 1 ? ' was' : 's were'} blocked and not sent: ${clauses.slice(0, 10).join(', ')}${more}.` };
}
