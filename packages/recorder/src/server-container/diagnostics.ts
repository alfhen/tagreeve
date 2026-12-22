import type { ServerContainerDiagnosticCategory, ServerContainerDiagnostics } from '@tagreeve/core';

/**
 * Sorts a container log line into a fixed category. Order matters: the first match wins, and a line that matches none
 * is `unrecognized`. The patterns are the only thing that reads log text, and the category is all that is kept: a
 * scrubber removes only the secrets it knows, so no line, scrubbed or not, is stored.
 */
const CATEGORY_PATTERNS: ReadonlyArray<readonly [Exclude<ServerContainerDiagnosticCategory, 'unrecognized'>, RegExp]> = [
  ['tlsError', /certificate|CERT_|self[- ]signed|UNABLE_TO_VERIFY|\bTLS\b|\bSSL\b|handshake/i],
  ['proxyRefused', /\b407\b|proxy authentication/i],
  ['connectionError', /ECONN\w*|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|socket hang up|fetch failed|timed out|timeout/i],
  ['unclaimedRequest', /no client (?:claimed|handled|matched)|not claimed by any client|unclaimed request/i],
  ['tagFailure', /\btags?\b[^\n]*(?:fail|error|exception)|(?:fail|error)[^\n]*\btag\b|sendHttpRequest|vendor call failed/i],
];

export function classifyLogLine(line: string): ServerContainerDiagnosticCategory | undefined {
  if (line.trim() === '') return undefined;
  for (const [category, pattern] of CATEGORY_PATTERNS) if (pattern.test(line)) return category;
  return 'unrecognized';
}

/** Counts lines by category as they arrive, so a count covers the whole run and not only the last lines. */
export function createDiagnosticsCounter(): { add(line: string): void; counts(): ServerContainerDiagnostics } {
  const counts: ServerContainerDiagnostics = {};
  return {
    add(line) {
      const category = classifyLogLine(line);
      if (category) counts[category] = (counts[category] ?? 0) + 1;
    },
    counts: () => ({ ...counts }),
  };
}
