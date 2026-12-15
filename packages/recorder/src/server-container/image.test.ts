import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeDocker } from './fake-docker.test-helper.ts';
import { BASE_ENV, DOCKER_NEEDED_MESSAGE, DOCKER_NO_ACCESS_MESSAGE, DISTROLESS_IMAGE, DOCKERFILE, GOOGLE_IMAGE, NODE_BUILD_IMAGE, baseImage, buildImage, imageTag, isDigestReference, PROBE_HOST, PROBE_SCRIPT, checkDockerPresent, runDocker } from './image.ts';

const DIGEST = `gcr.io/example/image@sha256:${'b'.repeat(64)}`;
const cleanup: string[] = [];

afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('pinned images', () => {
  it('are digests, not tags', () => {
    for (const image of [GOOGLE_IMAGE, NODE_BUILD_IMAGE, DISTROLESS_IMAGE]) {
      expect(image).toMatch(/@sha256:[0-9a-f]{64}$/);
      expect(isDigestReference(image)).toBe(true);
    }
  });

  it('rejects a tag as the base override', () => {
    expect(isDigestReference('gcr.io/example/image:stable')).toBe(false);
    expect(() => baseImage({ [BASE_ENV]: 'gcr.io/example/image:stable' })).toThrow(BASE_ENV);
    expect(baseImage({ [BASE_ENV]: DIGEST })).toBe(DIGEST);
    expect(baseImage({})).toBe(GOOGLE_IMAGE);
  });
});

describe('Dockerfile', () => {
  it('takes Google files from the Google image, not from the build context', () => {
    const copies = DOCKERFILE.split('\n').filter((line) => line.startsWith('COPY'));
    expect(copies.length).toBeGreaterThan(0);
    for (const line of copies) expect(line).toContain('--from=');
    expect(DOCKERFILE).toContain('ARG GOOGLE_IMAGE=');
    expect(DOCKERFILE).not.toMatch(/docker push|--push/);
  });

  it("uses Google's own node_modules and rebuilds only re2, so npm resolves nothing at build time", () => {
    expect(DOCKERFILE).toMatch(/^COPY --from=google \/app\/node_modules /m);
    expect(DOCKERFILE).toMatch(/^RUN npm rebuild re2$/m);
    expect(DOCKERFILE).not.toMatch(/npm (install|i|ci)\b/);
  });
});

describe('buildImage', () => {
  it('writes the Dockerfile into a temp context and builds for arm64 with the version tag', async () => {
    const fake = createFakeDocker();
    cleanup.push(fake.dir);
    const tempRoot = mkdtempSync(join(tmpdir(), 'tagreeve-build-root-'));
    cleanup.push(tempRoot);
    const result = await buildImage({ version: '1.2.3', arch: 'arm64', env: fake.env(), tempRoot });
    expect(result).toEqual({ status: 'built', tag: imageTag('1.2.3'), imageId: `sha256:${'a'.repeat(64)}` });
    const build = fake.calls().find((call) => call.argv[0] === 'build');
    expect(build?.dockerfile).toBe(DOCKERFILE);
    expect(build?.argv).toEqual(['build', '--platform', 'linux/arm64', '--build-arg', `GOOGLE_IMAGE=${GOOGLE_IMAGE}`, '--tag', 'tagreeve-sgtm:1.2.3', expect.any(String)]);
    expect(readdirSync(tempRoot)).toEqual([]);
    expect(fake.calls().some((call) => call.argv.some((arg) => arg === 'push' || arg === 'login' || arg === '--push'))).toBe(false);
  });

  it('passes the base override as a build argument', async () => {
    const fake = createFakeDocker();
    cleanup.push(fake.dir);
    await buildImage({ version: '1.0.0', arch: 'arm64', env: fake.env({}, { [BASE_ENV]: DIGEST }) });
    expect(fake.calls().find((call) => call.argv[0] === 'build')?.argv).toContain(`GOOGLE_IMAGE=${DIGEST}`);
  });

  it('needs no build on amd64 and runs no docker command', async () => {
    const fake = createFakeDocker();
    cleanup.push(fake.dir);
    expect(await buildImage({ version: '1.0.0', arch: 'x64', env: fake.env() })).toEqual({ status: 'not-needed', image: GOOGLE_IMAGE });
    expect(fake.calls()).toEqual([]);
  });

  it('reports a missing docker command', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'tagreeve-no-docker-'));
    cleanup.push(empty);
    expect(await buildImage({ version: '1.0.0', arch: 'arm64', env: { PATH: empty } })).toEqual({ status: 'dockerMissing', message: DOCKER_NEEDED_MESSAGE });
  });

  it('says the engine does not answer when docker exits non-zero on version, and starts no build', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tagreeve-down-docker-'));
    cleanup.push(dir);
    const log = join(dir, 'calls.log');
    writeFileSync(join(dir, 'docker'), `#!/bin/sh\necho "$1" >> "${log}"\necho "Cannot connect to the Docker daemon" >&2\nexit 1\n`);
    chmodSync(join(dir, 'docker'), 0o755);
    const result = await buildImage({ version: '1.0.0', arch: 'arm64', env: { PATH: `${dir}:/usr/bin:/bin` } });
    expect(result).toEqual({ status: 'dockerMissing', message: 'Docker is installed, but its engine does not answer. Start Docker and try again.' });
    expect(DOCKER_NEEDED_MESSAGE).toBe('Docker is needed for --server-container. Install it from https://docs.docker.com/get-docker/');
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['version']);
  });

  it('says access was refused when docker prints permission denied and exits 1, and starts no build', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tagreeve-denied-docker-'));
    cleanup.push(dir);
    const log = join(dir, 'calls.log');
    writeFileSync(join(dir, 'docker'), `#!/bin/sh\necho "$1" >> "${log}"\necho "permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock" >&2\nexit 1\n`);
    chmodSync(join(dir, 'docker'), 0o755);
    const result = await buildImage({ version: '1.0.0', arch: 'arm64', env: { PATH: `${dir}:/usr/bin:/bin` } });
    expect(result).toEqual({ status: 'dockerMissing', message: DOCKER_NO_ACCESS_MESSAGE });
    expect(DOCKER_NO_ACCESS_MESSAGE).toBe('Docker is installed, but it refused access. Check that this user may run the docker command and use the Docker socket, then try again.');
    expect(DOCKER_NO_ACCESS_MESSAGE).not.toMatch(/docker\.sock|permission denied/);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['version']);
    const check = await checkDockerPresent({ PATH: `${dir}:/usr/bin:/bin` });
    expect(Object.keys(check).sort()).toEqual(['denied', 'missing', 'ok', 'serverVersion']);
    expect(check.denied).toBe(true);
  });

  it('keeps EACCES for a docker file that cannot run and says access was refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tagreeve-noexec-docker-'));
    cleanup.push(dir);
    writeFileSync(join(dir, 'docker'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(dir, 'docker'), 0o644);
    expect(statSync(join(dir, 'docker')).mode & 0o111).toBe(0);
    const result = await runDocker(['version'], { env: { PATH: dir } });
    expect(result.spawnCode).toBe('EACCES');
    expect(result.missing).toBe(false);
    expect(await buildImage({ version: '1.0.0', arch: 'arm64', env: { PATH: dir } })).toEqual({ status: 'dockerMissing', message: DOCKER_NO_ACCESS_MESSAGE });
  });

  it.each([
    ['Access is denied.', 'error during connect: open //./pipe/docker_engine: Access is denied.'],
    ['mixed case', 'Permission Denied while trying to connect to the Docker daemon socket'],
  ])('matches the stderr wording case-insensitively: %s', async (_name, line) => {
    const dir = mkdtempSync(join(tmpdir(), 'tagreeve-denied-docker-'));
    cleanup.push(dir);
    writeFileSync(join(dir, 'docker'), `#!/bin/sh\necho "${line}" >&2\nexit 1\n`);
    chmodSync(join(dir, 'docker'), 0o755);
    expect((await checkDockerPresent({ PATH: `${dir}:/usr/bin:/bin` })).denied).toBe(true);
  });

  it('does not mark docker denied when version exits 0 with a denied line on stderr', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tagreeve-warn-docker-'));
    cleanup.push(dir);
    writeFileSync(join(dir, 'docker'), '#!/bin/sh\necho 27.0.1\necho "permission denied while trying to connect" >&2\nexit 0\n');
    chmodSync(join(dir, 'docker'), 0o755);
    expect(await checkDockerPresent({ PATH: `${dir}:/usr/bin:/bin` })).toEqual({ ok: true, denied: false, missing: false, serverVersion: '27.0.1' });
  });

  it('reports a failed build with the last lines of its error', async () => {
    const fake = createFakeDocker();
    cleanup.push(fake.dir);
    const result = await buildImage({ version: '1.0.0', arch: 'arm64', env: fake.env({ buildFail: true }) });
    expect(result).toEqual({ status: 'failed', message: 'step failed' });
  });
});

describe('PROBE_SCRIPT', () => {
  it('connects to the address argument and not to the host name', () => {
    expect(PROBE_SCRIPT).toContain('host: process.argv[1]');
    expect(PROBE_SCRIPT).toContain(`dns.lookup(${JSON.stringify(PROBE_HOST)}`);
  });
});
