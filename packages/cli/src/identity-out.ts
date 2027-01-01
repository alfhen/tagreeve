import { randomBytes } from 'node:crypto';
import { lstat, open, rename, stat, unlink } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import { hashEmail, hashPhone, hashPhoneDigits, type Hit, type Request, type RunRecords } from '@tagreeve/core';
import { exportIdsOf } from '@tagreeve/decoders';

/** One recorded hit with at least one listed ID. */
export interface IdentityOutHit {
  vendor: string;
  event: string | null;
  /** The hit's recorded time, in milliseconds since the epoch. */
  t: number;
  /** By the names of the fixed table in `EXPORT_IDS`, one string each. */
  ids: Record<string, string>;
}

/** The whole file. These keys are the documented list: a new key is a new disclosure and needs a docs change. */
export interface IdentityOut {
  host: string;
  /** The run ID of the record this file was made from. */
  runId: string;
  window: { startedAt: number; endedAt: number };
  identity: { email: string; emailSha256: string; phone: string; phoneSha256: string; phoneDigitsSha256: string } | null;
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
      if (Object.keys(ids).length > 0) hits.push({ vendor: group[i]!.vendor, event: group[i]!.event, t: group[i]!.t, ids });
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
    runId: run.id,
    window: { startedAt: run.startedAt, endedAt },
    identity: run.identity
      ? { email: run.identity.email, emailSha256: hashEmail(run.identity.email).hex, phone: run.identity.phone, phoneSha256: hashPhone(run.identity.phone).hex, phoneDigitsSha256: hashPhoneDigits(run.identity.phone).hex }
      : null,
    hits,
  };
}

// Not path.join: it folds `link/..` before the filesystem follows the link, which would pick a different folder than the one the destination is in.
const tempPath = (path: string): string => `${dirname(path)}${dirname(path).endsWith(sep) ? '' : sep}.identity-out-${randomBytes(6).toString('hex')}.tmp`;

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
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error';
    return ['ENOENT', 'ENOTDIR'].includes(code) ? `--identity-out ${path}: the folder ${dirname(path)} does not exist.` : `--identity-out ${path}: the folder ${dirname(path)} cannot be read: ${code}.`;
  }
  // The same create-and-remove that writeIdentityOut does, so a folder that stats fine but takes no file fails before the run.
  const probe = tempPath(path);
  let created;
  try {
    created = await open(probe, 'wx', 0o600);
  } catch (error) {
    return `--identity-out ${path}: the folder ${dirname(path)} cannot take a new file: ${(error as NodeJS.ErrnoException).code ?? 'unknown error'}.`;
  }
  let closeCode: string | undefined;
  try {
    await created.close();
  } catch (error) {
    closeCode = (error as NodeJS.ErrnoException).code ?? 'unknown error';
  }
  try {
    await unlink(probe);
  } catch (error) {
    return `--identity-out ${path}: the folder ${dirname(path)} took a test file but it could not be removed: ${(error as NodeJS.ErrnoException).code ?? 'unknown error'}.`;
  }
  if (closeCode) return `--identity-out ${path}: the folder ${dirname(path)} cannot take a new file: closing the test file failed: ${closeCode}.`;
  return undefined;
}

/**
 * Writes a new owner-only file beside the target and renames it over the target. The target is never opened, so a link
 * there is replaced, not followed, and an older file is never truncated before it is private.
 */
export async function writeIdentityOut(path: string, data: IdentityOut): Promise<void> {
  const temp = tempPath(path);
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
