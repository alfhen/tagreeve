import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { hashEmail, hashPhone } from '../packages/core/src/index.ts';
import { outDir, root, runCli, scenario, site } from './cli-helpers.ts';

const cli = join(root, 'dist/cli.js');

interface IdentityFile {
  host: string;
  runId: string;
  window: { startedAt: number; endedAt: number };
  identity: { email: string; emailSha256: string; phone: string; phoneSha256: string; phoneDigitsSha256: string };
  hits: { vendor: string; event: string | null; t: number; ids: Record<string, string> }[];
}

// The fixture's own constants: /identifiers?control=1, /loader-prefix and /meta-gateway.
const CID = '1111111111.2222222222';
const FBP_CONTROL = 'fb.1.1700000000000.1234567890';
const DATA_TAG_EID = 'pw-eid-datatag-1';
const GATEWAY = { fbp: 'fb.1.1700000000.TEST-FBP-AAAA', fbc: 'fb.1.1700000000.TEST-FBC-AAAA', event_id: 'evt-12345678' };

function report(input: string, html: string): Promise<number> {
  return new Promise((resolve) => {
    execFile(process.execPath, [cli, 'report', input, '--html', html], { cwd: root }, (error) => resolve(error ? ((error as { code?: number }).code ?? 1) : 0));
  });
}

const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

const forms = (text: string) => {
  const digest = createHash('sha256').update(text, 'utf8').digest();
  return [digest.toString('hex'), digest.toString('base64'), digest.toString('base64url')];
};

async function folder(name: string): Promise<string> {
  const dir = join(outDir, name);
  await mkdir(dir, { recursive: true });
  return dir;
}

const args = (out: string, extra: string[]) => ['run', scenario('identity-out'), '--site', site.url, '--out', out, '--seed', '1', ...extra];

test('I160-1: --identity-out writes an owner-only file with the host, window, identity and the table IDs of the fixture hits', async () => {
  const dir = await folder('i1');
  const file = join(dir, 'identity.json');
  const r = await runCli(args(dir, ['--json', '--identity-out', file]));
  expect(r.code, r.stderr).toBe(0);
  expect((await stat(file)).mode & 0o777).toBe(0o600);

  const data = JSON.parse(await readFile(file, 'utf8')) as IdentityFile;
  const { run } = r.records!;
  expect(Object.keys(data)).toEqual(['host', 'runId', 'window', 'identity', 'hits']);
  expect(data.runId).toBe(run.id);
  expect(data.host).toBe(new URL(site.url).hostname);
  expect(data.window.startedAt).toBe(run.startedAt);
  expect(data.window.endedAt).toBeGreaterThan(data.window.startedAt);
  expect(data.identity).toEqual({ email: run.identity!.email, emailSha256: hashEmail(run.identity!.email).hex, phone: run.identity!.phone, phoneSha256: hashPhone(run.identity!.phone).hex, phoneDigitsSha256: sha256Hex(run.identity!.phone.replace(/\D/g, '')) });
  expect(data.hits).toEqual(
    expect.arrayContaining([
      { vendor: 'ga4', event: 'page_view', t: expect.any(Number), ids: { client_id: CID } },
      { vendor: 'meta', event: 'PageView', t: expect.any(Number), ids: { fbp: FBP_CONTROL } },
      { vendor: 'ga4', event: 'page_view', t: expect.any(Number), ids: { client_id: CID, event_id: 'pw-eid-prefix-1' } },
      { vendor: 'sgtm', event: 'purchase', t: expect.any(Number), ids: { client_id: CID, event_id: 'pw-eid-prefix-2' } },
      { vendor: 'sgtm', event: 'purchase', t: expect.any(Number), ids: { event_id: DATA_TAG_EID } },
      { vendor: 'meta-gateway', event: 'PageView', t: expect.any(Number), ids: GATEWAY },
    ]),
  );
  for (const hit of data.hits) expect(Object.keys(hit)).toEqual(['vendor', 'event', 't', 'ids']);
  // Each entry's t is the time its own request's hit recorded. A request is found by a value only it holds, so two hits may tie in a millisecond and a swap still fails.
  const { hits, requests } = r.records!;
  // A loader request holds the real path and query base64-encoded in its k parameter.
  const text = (q: (typeof requests)[number]) => `${q.url} ${q.postData ?? ''} ${Buffer.from(new URL(q.url).searchParams.get('k') ?? '', 'base64').toString()}`;
  const timeOf = (vendor: string, event: string, needle: string, not?: string) => {
    const owner = requests.filter((q) => text(q).includes(needle) && !(not && text(q).includes(not)));
    const times = hits.filter((h) => h.vendor === vendor && h.event === event && owner.some((q) => q.id === h.requestId)).map((h) => h.t);
    expect(times, `${vendor} ${event} ${needle}`).toHaveLength(1);
    return times[0]!;
  };
  const entryOf = (vendor: string, event: string, match: (ids: Record<string, string>) => boolean) => data.hits.find((h) => h.vendor === vendor && h.event === event && match(h.ids))!;
  const cases = [
    ['ga4', 'page_view', 'pw-eid-prefix-1', undefined, (ids: Record<string, string>) => ids.event_id === 'pw-eid-prefix-1'],
    ['ga4', 'page_view', CID, 'pw-eid-prefix-1', (ids: Record<string, string>) => ids.client_id === CID && ids.event_id === undefined],
    ['sgtm', 'purchase', 'pw-eid-prefix-2', undefined, (ids: Record<string, string>) => ids.event_id === 'pw-eid-prefix-2'],
    ['sgtm', 'purchase', DATA_TAG_EID, undefined, (ids: Record<string, string>) => ids.event_id === DATA_TAG_EID],
    ['meta', 'PageView', FBP_CONTROL, undefined, (ids: Record<string, string>) => ids.fbp === FBP_CONTROL],
    ['meta-gateway', 'PageView', GATEWAY.event_id, undefined, (ids: Record<string, string>) => ids.event_id === GATEWAY.event_id],
  ] as const;
  for (const [vendor, event, needle, not, match] of cases) expect(entryOf(vendor, event, match).t, `${vendor} ${needle}`).toBe(timeOf(vendor, event, needle, not));
  // The two ga4 page_view hits are on pages a wait apart, so their times must differ.
  expect(entryOf('ga4', 'page_view', (ids) => ids.event_id === undefined && ids.client_id === CID).t).not.toBe(entryOf('ga4', 'page_view', (ids) => ids.event_id === 'pw-eid-prefix-1').t);
}, 240_000);

test('I160-2: stdout, stderr and the HTML report hold none of the file values, in --json and in text mode', async () => {
  for (const mode of ['json', 'text']) {
    const dir = await folder(`i2-${mode}`);
    const file = join(dir, 'identity.json');
    const r = await runCli(args(dir, [...(mode === 'json' ? ['--json'] : []), '--identity-out', file]));
    expect(r.code, r.stderr).toBe(0);
    const data = JSON.parse(await readFile(file, 'utf8')) as IdentityFile;
    const record = (await readdir(dir)).find((f) => f.endsWith('.jsonl'))!;
    const html = join(dir, 'report.html');
    expect(await report(join(dir, record), html)).toBe(0);
    const text = await readFile(html, 'utf8');
    const written = data.hits.flatMap((h) => Object.values(h.ids));
    const { identity } = data;
    const protectedValues = [
      identity.email, identity.phone, identity.emailSha256, identity.phoneSha256, identity.phoneDigitsSha256,
      ...forms(identity.email.trim().toLowerCase()), ...forms('+' + identity.phone.replace(/\D/g, '')), ...forms(identity.phone.replace(/\D/g, '')),
      ...written,
    ];
    // Controls: every value is in this run's file and the two Data Client IDs are among the written IDs, so an absence below means something.
    expect(written).toEqual(expect.arrayContaining([CID, FBP_CONTROL, 'pw-eid-prefix-1', 'pw-eid-prefix-2', DATA_TAG_EID, ...Object.values(GATEWAY)]));
    expect(identity.emailSha256).toBe(sha256Hex(identity.email.trim().toLowerCase()));
    expect(identity.phoneSha256).toBe(sha256Hex('+' + identity.phone.replace(/\D/g, '')));
    expect(identity.phoneDigitsSha256).toBe(sha256Hex(identity.phone.replace(/\D/g, '')));
    expect(await readFile(join(dir, record), 'utf8')).toContain(GATEWAY.event_id);
    const leaks = (body: string) => protectedValues.filter((value) => body.includes(value));
    for (const [name, body] of Object.entries({ stdout: r.stdout, stderr: r.stderr, html: text })) expect(leaks(body), `${mode} ${name} holds protected values`).toEqual([]);
    if (mode === 'json') expect((JSON.parse(r.stdout) as { identityOut: string }).identityOut).toBe(file);
    else expect(r.stdout).toContain(`Identity file: ${file}`);
    const runLine = JSON.parse((await readFile(join(dir, record), 'utf8')).split('\n')[0]!) as { site: string; startedAt: number };
    expect(text).toContain(`<dt>Started</dt><dd>${new Date(runLine.startedAt).toISOString()}</dd>`);
    expect(text).toContain(`<dt>Site host</dt><dd>${new URL(runLine.site).host}</dd>`);
  }
}, 240_000);

test('I160-2: the --json results and hit counts match a run without the option, and the run writes no file without it', async () => {
  const withDir = await folder('opt-on');
  const withoutDir = await folder('opt-off');
  const on = await runCli(args(withDir, ['--json', '--identity-out', join(withDir, 'identity.json')]));
  const off = await runCli(args(withoutDir, ['--json']));
  expect(off.code, off.stderr).toBe(0);
  const parse = (stdout: string) => JSON.parse(stdout) as Record<string, unknown>;
  const { identityOut, ...onRest } = parse(on.stdout);
  expect(identityOut).toBeTypeOf('string');
  const offSummary = parse(off.stdout);
  expect(Object.keys(onRest).sort()).toEqual(Object.keys(offSummary).sort());
  // Evidence IDs are random for each run, so a result is compared by everything else and its evidence count.
  const comparable = (results: unknown) => (results as { evidence?: string[] }[]).map(({ evidence, ...rest }) => ({ ...rest, evidenceCount: evidence?.length ?? 0 }));
  expect(comparable(onRest.results)).toEqual(comparable(offSummary.results));
  expect((onRest.results as unknown[]).length).toBeGreaterThan(0);
  expect(onRest.hits).toEqual(offSummary.hits);
  expect(on.records!.hits.length).toBe(off.records!.hits.length);
  expect(await readdir(withoutDir)).toEqual([expect.stringMatching(/\.jsonl$/)]);
}, 240_000);

test('I160-4: a missing folder, a folder, a link and an empty path exit 2 with no record, and suite refuses the option', async () => {
  const dir = await folder('i4');
  await writeFile(join(dir, 'real.json'), 'keep');
  await symlink(join(dir, 'real.json'), join(dir, 'link.json'));
  for (const [name, target] of [['missing', join(dir, 'nope', 'f.json')], ['folder', dir], ['link', join(dir, 'link.json')], ['empty', '']] as const) {
    const out = join(outDir, `never-${name}`);
    const r = await runCli(args(out, ['--identity-out', target]));
    expect(r.code, name).toBe(2);
    expect(r.stderr).toContain('--identity-out');
    await expect(stat(out), name).rejects.toMatchObject({ code: 'ENOENT' });
  }
  expect(await readFile(join(dir, 'real.json'), 'utf8')).toBe('keep');
  const suite = await runCli(['suite', outDir, '--site', site.url, '--identity-out', join(dir, 'f.json')]);
  expect(suite.code).toBe(2);
  expect(suite.stderr).toContain('--identity-out is only for run');
}, 240_000);

test('a run that fails after it starts still writes the owner-only identity file and exits 1', async () => {
  const dir = await folder('failed-run');
  const file = join(dir, 'identity.json');
  const r = await runCli(['run', scenario('wait-hit-timeout'), '--site', site.url, '--out', dir, '--seed', '1', '--identity-out', file]);
  expect(r.code, r.stderr).toBe(1);
  expect(r.stderr).toContain('no hit ga4 page_view within 1s');
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  const data = JSON.parse(await readFile(file, 'utf8')) as IdentityFile;
  expect(data.host).toBe(new URL(site.url).hostname);
  expect(data.window.endedAt).toBeGreaterThanOrEqual(data.window.startedAt);
}, 90_000);
