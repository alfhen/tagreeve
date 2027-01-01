import type { Flag } from '@tagreeve/core';

export function readOnlyBlocked(flags: readonly Flag[]): { pass: boolean; evidence: string[]; message: string } {
  const groups = new Map<string, number>();
  const evidence: string[] = [];
  let total = 0;
  for (const flag of flags) {
    if (flag.kind !== 'readOnlyBlocked') continue;
    const match = /^Read-only mode blocked (\d+) (?:request\(s\):|redirect\(s\) to) ([A-Z]+) (\S+?)(?: \(readOnlyAllow|\. Nothing was sent\.)/.exec(flag.detail);
    if (!match) continue;
    const count = Number(match[1]);
    const label = `${match[3]} ${match[2]}`;
    total += count;
    groups.set(label, (groups.get(label) ?? 0) + count);
    evidence.push(flag.id, ...flag.recordIds);
  }
  if (!total) return { pass: true, evidence: [], message: 'No write was blocked.' };
  const clauses = [...groups].map(([label, count]) => `${label} x${count}`);
  const more = clauses.length > 10 ? `, and ${clauses.length - 10} more` : '';
  return { pass: false, evidence, message: `${total} write${total === 1 ? ' was' : 's were'} blocked and not sent: ${clauses.slice(0, 10).join(', ')}${more}.` };
}
