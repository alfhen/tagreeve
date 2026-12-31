import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createIdentity, newId, type Hit, type Request, type Run, type RunRecords, type Step } from '@tagreeve/core';
import { decodeRequest } from '@tagreeve/decoders';
import { parseCli } from './args.ts';
import { buildIdentityOut, checkIdentityOutPath, writeIdentityOut } from './identity-out.ts';
import { useTempDirs } from './temp-dir.test-helper.ts';

const tempDir = useTempDirs();
const identity = createIdentity(7);
const runId = newId('run');
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function request(url: string, postData: string | null = null, t = 10): Request {
  return { type: 'request', id: newId('request'), runId, stepId: null, t, method: postData ? 'POST' : 'GET', url, resourceType: 'fetch', frameUrl: null, initiator: null, headers: {}, postData, outcome: 'stubbed' } as unknown as Request;
}

const loader = (real: string) => request(`http://127.0.0.1:4000/pwpath/pwloader?k=${encodeURIComponent(Buffer.from(real).toString('base64'))}`, '');
const batch = request('https://www.google-analytics.com/g/collect?v=2&tid=G-PWTEST0001', 'cid=1111111111.1700000001&uid=user-a&en=page_view&ep.event_id=eid-1\ncid=2222222222.1700000002&en=scroll\nen=click');
const ga4Loader = loader('/g/collect?v=2&tid=G-PWTEST0001&cid=3333333333.1700000003&en=page_view&ep.event_id=pw-eid-prefix-1');
const dataLoader = loader('/data?v=2&tid=G-PWTEST0001&cid=3333333333.1700000003&event=purchase&standin=data');
const capi = request(
  'https://graph.facebook.com/v21.0/100000000000001/events?access_token=pw-fixture-access-token',
  JSON.stringify({ data: [{ event_name: 'PageView', event_id: 'evt-a', user_data: { fbp: 'fb.1.1.A' } }, { event_name: 'Purchase', event_id: 'evt-b', user_data: { fbp: 'fb.1.1.B', fbc: 'fb.1.1.CB' } }] }),
);
const ads = request('https://www.googleadservices.com/pagead/conversion/000000001/?gclid=TEST-GCLID-1&gbraid=TEST-GBRAID-1&wbraid=TEST-WBRAID-1&userId=user-c');
const meta = request(`https://www.facebook.com/tr/?id=100000000000001&ev=Purchase&eid=evt-7f3a9c2e1b&ud[em]=${sha(identity.email)}`);
const requests = [batch, ga4Loader, dataLoader, capi, ads, meta];
const hits = requests.flatMap((r) => decodeRequest(r));
const run = { type: 'run', id: runId, scenario: 'x.yml', site: 'http://shop.example:8080/start?token=abc', startedAt: 1_700_000_000_000, identity } as unknown as Run;
const steps = [
  { type: 'step', startedAt: 1_700_000_001_000, endedAt: 1_700_000_002_000 },
  { type: 'step', startedAt: 1_700_000_002_000, endedAt: 1_700_000_005_500 },
] as unknown as Step[];
const records: Pick<RunRecords, 'run' | 'steps' | 'requests' | 'hits'> = { run, steps, requests, hits };

test('I160-3: the file holds exactly the documented keys, and the window ends at the latest hit', () => {
  const late = { ...hits[0]!, t: 1_700_000_009_000 };
  const out = buildIdentityOut({ ...records, hits: [...hits, late] });
  expect(Object.keys(out)).toEqual(['host', 'window', 'identity', 'hits']);
  expect(out.host).toBe('shop.example');
  expect(out.window).toEqual({ startedAt: 1_700_000_000_000, endedAt: 1_700_000_009_000 });
  expect(out.identity).toEqual({
    email: identity.email,
    emailSha256: sha(identity.email.trim().toLowerCase()),
    phone: identity.phone,
    phoneSha256: sha('+' + identity.phone.replace(/\D/g, '')),
  });
  for (const hit of out.hits) expect(Object.keys(hit)).toEqual(['vendor', 'event', 'ids']);
});

test('I160-3: each hit gets exactly its own values, behind the loader too, and a hit with none is left out', () => {
  expect(buildIdentityOut(records).hits).toEqual([
    { vendor: 'ga4', event: 'page_view', ids: { client_id: '1111111111.1700000001', user_id: 'user-a', event_id: 'eid-1' } },
    { vendor: 'ga4', event: 'scroll', ids: { client_id: '2222222222.1700000002' } },
    { vendor: 'ga4', event: 'page_view', ids: { client_id: '3333333333.1700000003', event_id: 'pw-eid-prefix-1' } },
    { vendor: 'sgtm', event: 'purchase', ids: { client_id: '3333333333.1700000003' } },
    { vendor: 'meta-capi', event: 'PageView', ids: { fbp: 'fb.1.1.A', event_id: 'evt-a' } },
    { vendor: 'meta-capi', event: 'Purchase', ids: { fbp: 'fb.1.1.B', fbc: 'fb.1.1.CB', event_id: 'evt-b' } },
    { vendor: 'google-ads', event: 'conversion', ids: { gclid: 'TEST-GCLID-1', gbraid: 'TEST-GBRAID-1', wbraid: 'TEST-WBRAID-1', user_id: 'user-c' } },
    { vendor: 'meta', event: 'Purchase', ids: { event_id: 'evt-7f3a9c2e1b' } },
  ]);
});

test('the window ends at the last step when nothing was recorded later, and a run with no identity gives null', () => {
  expect(buildIdentityOut({ run, steps, requests: [], hits: [] }).window).toEqual({ startedAt: 1_700_000_000_000, endedAt: 1_700_000_005_500 });
  expect(buildIdentityOut({ run: { ...run, identity: null }, steps: [], requests: [], hits: [] })).toEqual({
    host: 'shop.example',
    window: { startedAt: 1_700_000_000_000, endedAt: 1_700_000_000_000 },
    identity: null,
    hits: [],
  });
});

test('the file is written with mode 0600, also over a file that was open to everyone', async () => {
  const dir = await tempDir('identity-out-');
  const path = join(dir, 'identity.json');
  await writeFile(path, 'old', { mode: 0o666 });
  await writeIdentityOut(path, buildIdentityOut(records));
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect((JSON.parse(await readFile(path, 'utf8')) as { host: string }).host).toBe('shop.example');
});

test('a link at the path is replaced, not followed, and the file it pointed to is left alone', async () => {
  const dir = await tempDir('identity-out-');
  const other = join(dir, 'other.json');
  await writeFile(other, 'keep');
  const path = join(dir, 'identity.json');
  await symlink(other, path);
  await writeIdentityOut(path, buildIdentityOut(records));
  expect(await readFile(other, 'utf8')).toBe('keep');
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect((await readdir(dir)).sort()).toEqual(['identity.json', 'other.json']);
});

test('I160-4: a path in a missing folder, a folder, a link and an empty path are refused; a new file in an existing folder is not', async () => {
  const dir = await tempDir('identity-out-');
  await mkdir(join(dir, 'sub'));
  expect(await checkIdentityOutPath(join(dir, 'missing', 'f.json'))).toMatch(/does not exist/);
  expect(await checkIdentityOutPath(join(dir, 'sub'))).toMatch(/is a folder/);
  expect(await checkIdentityOutPath('')).toMatch(/needs a file path/);
  await writeFile(join(dir, 'file'), '');
  expect(await checkIdentityOutPath(join(dir, 'file', 'f.json'))).toMatch(/is not a folder/);
  await symlink(join(dir, 'file'), join(dir, 'link.json'));
  expect(await checkIdentityOutPath(join(dir, 'link.json'))).toMatch(/not a regular file/);
  expect(await checkIdentityOutPath(join(dir, 'new.json') + '/')).toMatch(/ends with a separator/);
  expect(await checkIdentityOutPath(join(dir, 'new.json'))).toBeUndefined();
  expect(await checkIdentityOutPath(join(dir, 'file'))).toBeUndefined();
});

test('I160-4: --identity-out is a run option and every other command, suite included, refuses it', () => {
  expect(parseCli(['run', 's.yml', '--site', 'http://localhost:3000', '--identity-out', 'id.json'])).toMatchObject({ identityOut: 'id.json' });
  expect(parseCli(['run', 's.yml', '--site', 'http://localhost:3000'])).not.toHaveProperty('identityOut');
  for (const argv of [['suite', '--site', 'http://localhost:3000'], ['diff', 'a.jsonl', 'b.jsonl'], ['baseline', 'save', 'r.jsonl'], ['report', 'r.jsonl', '--html', 'o.html'], ['init'], ['install-browser'], ['server-container', 'build']]) {
    expect(() => parseCli([...argv, '--identity-out', 'id.json']), argv[0]).toThrow(/--identity-out is only for run/);
    expect(() => parseCli(argv), argv[0]).not.toThrow();
  }
});

test('a very long run gives its window, and a file name at the 255-byte limit is written', async () => {
  const many = Array.from({ length: 200_000 }, (_, i) => ({ ...hits[0]!, requestId: 'req_missing' as Hit['requestId'], t: 1_700_000_000_000 + i }));
  expect(buildIdentityOut({ run, steps: [], requests: [], hits: many }).window.endedAt).toBe(1_700_000_000_000 + 199_999);
  const dir = await tempDir('identity-out-');
  const path = join(dir, `${'a'.repeat(250)}.json`);
  expect(await checkIdentityOutPath(path)).toBeUndefined();
  await writeIdentityOut(path, buildIdentityOut(records));
  expect((await stat(path)).mode & 0o777).toBe(0o600);
});
