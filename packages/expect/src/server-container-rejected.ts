import { isServerContainerRequest, type Request, type Response } from '@tagreeve/core';

export interface ServerContainerRejected {
  pass: boolean;
  evidence: string[];
  message: string;
}

const NO_ANSWER = 'no answer';
const COUNTS = /^(\d+) of (\d+) requests to the server container were rejected/;

export function rejectedCounts(message: string | undefined): { rejected: number; counted: number } | null {
  const m = COUNTS.exec(message ?? '');
  return m ? { rejected: Number(m[1]), counted: Number(m[2]) } : null;
}

/**
 * How many browser requests to a `serverHosts` host the container would get. A `passed` request is left out, because a
 * service worker took it. An `unload` request is left out too: the page queues it and the recorder answers it, so it
 * never reaches the container. Redirect requests count.
 */
export function serverHostRequestCount(requests: readonly Request[], serverHosts: readonly string[]): number {
  return requests.filter(
    (r) => !r.captured && r.outcome !== 'passed' && r.initiator !== 'unload' && isServerContainerRequest(r, serverHosts),
  ).length;
}

/** The browser requests both container checks count: redirect hops are left out as well. */
function countedRequests(requests: readonly Request[], serverHosts: readonly string[]): Request[] {
  return requests.filter(
    (r) => !r.captured && r.outcome !== 'passed' && r.initiator !== 'unload' && r.initiator !== 'redirect' && isServerContainerRequest(r, serverHosts),
  );
}

/**
 * Browser requests that the local server container answered, judged by their status. A `passed` request never reached
 * the container (a service worker took it), so it is left out. The message holds counts and
 * status codes only, because a provider path can hold a loader ID.
 */
export function serverContainerRejected(
  requests: readonly Request[],
  responses: readonly Response[],
  serverHosts: readonly string[],
): ServerContainerRejected {
  const statusOf = new Map(responses.map((r) => [r.requestId, r.status]));
  const counted = countedRequests(requests, serverHosts);
  if (counted.length === 0) return { pass: true, evidence: [], message: 'No requests to the server container to check.' };
  const rejected = counted.filter((r) => {
    const status = statusOf.get(r.id);
    return status === undefined || status >= 400;
  });
  const warn = rejected.length >= 2 && rejected.length * 2 > counted.length;
  if (!warn) {
    return { pass: true, evidence: [], message: `${rejected.length} of ${counted.length} requests to the server container were rejected.` };
  }
  const byStatus = new Map<number, number>();
  let unanswered = 0;
  for (const r of rejected) {
    const status = statusOf.get(r.id);
    if (status === undefined) unanswered++;
    else byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
  }
  const parts = [...byStatus].sort((a, b) => a[0] - b[0]).map(([status, n]) => `${status}: ${n}`);
  if (unanswered > 0) parts.push(`${NO_ANSWER}: ${unanswered}`);
  return {
    pass: false,
    evidence: rejected.map((r) => r.id),
    message: `${rejected.length} of ${counted.length} requests to the server container were rejected (${parts.join(', ')}).`,
  };
}

export interface ServerContainerSilent {
  pass: boolean;
  evidence: string[];
  message: string;
}

export interface SilentInput {
  requests: readonly Request[];
  responses: readonly Response[];
  serverHosts: readonly string[];
  /** The result of `serverContainerRejected` for the same records. */
  rejected: ServerContainerRejected;
  /** How many hits were decoded from the container's calls: the `calls` of the summary. */
  decodedCalls: number;
  /** How many of the container's own calls were recorded. */
  containerCalls: number;
  rejectCell: boolean;
  hasDiagnostics: boolean;
}

/**
 * Warns when the container answered browser requests and sent no vendor call that a decoder reads. A container that
 * rejected the requests is not judged, because `serverContainerRejected` already says so. The message holds counts only.
 */
export function serverContainerSilent(input: SilentInput): ServerContainerSilent {
  const counted = countedRequests(input.requests, input.serverHosts);
  if (counted.length === 0) return { pass: true, evidence: [], message: 'No requests to the server container to check.' };
  if (!input.rejected.pass) return { pass: true, evidence: [], message: 'Not judged: the server container rejected most browser requests.' };
  const statusOf = new Map(input.responses.map((r) => [r.requestId, r.status]));
  const answered = counted.filter((r) => {
    const status = statusOf.get(r.id);
    return status !== undefined && status < 400;
  });
  if (answered.length === 0) return { pass: true, evidence: [], message: 'Not judged: the server container answered no browser request.' };
  if (input.decodedCalls > 0) return { pass: true, evidence: answered.map((r) => r.id), message: `The server container sent ${input.decodedCalls} vendor call${input.decodedCalls === 1 ? '' : 's'}.` };
  const parts = [
    `The server container answered ${answered.length} of ${counted.length} browser requests and sent no vendor call that Tagreeve decodes (${input.containerCalls} other call${input.containerCalls === 1 ? '' : 's'}).`,
  ];
  if (input.rejectCell) parts.push('A reject cell may send nothing by design.');
  if (input.hasDiagnostics) parts.push('The record keeps fixed diagnostic categories and counts.');
  return { pass: false, evidence: answered.map((r) => r.id), message: parts.join(' ') };
}
