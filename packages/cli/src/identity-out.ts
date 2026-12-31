import { randomBytes } from 'node:crypto';
import { lstat, open, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { hashEmail, hashPhone, type Hit, type Request, type RunRecords } from '@tagreeve/core';
import { exportIdsOf } from '@tagreeve/decoders';

/** One recorded hit with at least one listed ID. */
export interface IdentityOutHit {
  vendor: string;
  event: string | null;
  /** By the names of the fixed table in `EXPORT_IDS`, one string each. */
  ids: Record<string, string>;
}

/** The whole file. These keys are the documented list: a new key is a new disclosure and needs a docs change. */
export interface IdentityOut {
  host: string;
  window: { startedAt: number; endedAt: number };
  identity: { email: string; emailSha256: string; phone: string; phoneSha256: string } | null;
  hits: IdentityOutHit[];
}

/** Pairs each recorded hit with its request by `requestId`, so a hit behind a Stape loader reads the real request's IDs. */
export function buildIdentityOut(records: Pick<RunRecords, 'run' | 'steps' | 'requests' | 'hits'>): IdentityOut {
  const { run } = records;
  const requests = new Map<string, Request>(records.requests.map((r) => [r.id, r]));
  const byRequest = new Map<string, Hit[]>();
  for (const hit of records.hits) {
    const group = byRequest.get(hit.requestId);
    if (group) group.push(hit);
    else byRequest.set(hit.requestId, [hit]);
  }
  const hits: IdentityOutHit[] = [];
  for (const [requestId, group] of byRequest) {
    const request = requests.get(requestId);
    if (!request) continue;
    exportIdsOf(request, group).forEach((ids, i) => {
      if (Object.keys(ids).length > 0) hits.push({ vendor: group[i]!.vendor, event: group[i]!.event, ids });
    });
  }
  // Unload sends and server container calls can be recorded after the last step ends.
  // Not Math.max(...list): a long run exceeds the engine's argument limit.
  let endedAt = run.startedAt;
  for (const step of records.steps) endedAt = Math.max(endedAt, step.endedAt ?? 0);
  for (const request of records.requests) endedAt = Math.max(endedAt, request.t);
  for (const hit of records.hits) endedAt = Math.max(endedAt, hit.t);
  return {
    host: new URL(run.site).hostname,
    window: { startedAt: run.startedAt, endedAt },
    identity: run.identity
      ? { email: run.identity.email, emailSha256: hashEmail(run.identity.email).hex, phone: run.identity.phone, phoneSha256: hashPhone(run.identity.phone).hex }
      : null,
    hits,
  };
}

/** The reason the path cannot be written, or undefined. Names no value. */
export async function checkIdentityOutPath(path: string): Promise<string | undefined> {
  if (path === '') return '--identity-out needs a file path.';
  if (/[\\/]$/.test(path)) return `--identity-out ${path} ends with a separator. Give a file path.`;
  try {
    const found = await lstat(path);
    if (found.isDirectory()) return `--identity-out ${path} is a folder. Give a file path.`;
    if (!found.isFile()) return `--identity-out ${path} is not a regular file. A link or a device is not replaced.`;
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return `--identity-out ${path} cannot be read: ${(error as NodeJS.ErrnoException).code ?? 'unknown error'}.`;
  }
  try {
    if (!(await stat(dirname(path))).isDirectory()) return `--identity-out ${path}: ${dirname(path)} is not a folder.`;
  } catch {
    return `--identity-out ${path}: the folder ${dirname(path)} does not exist.`;
  }
  return undefined;
}

/**
 * Writes a new owner-only file beside the target and renames it over the target. The target is never opened, so a link
 * there is replaced, not followed, and an older file is never truncated before it is private.
 */
export async function writeIdentityOut(path: string, data: IdentityOut): Promise<void> {
  const temp = join(dirname(path), `.identity-out-${randomBytes(6).toString('hex')}.tmp`);
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.chmod(0o600);
      await file.writeFile(`${JSON.stringify(data, null, 2)}\n`);
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}
