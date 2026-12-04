import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, symlinkSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, test } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('package.json has the tagreeve bin only', () => {
  const pkg = JSON.parse(read('package.json')) as { bin: Record<string, string> };
  expect(Object.keys(pkg.bin)).toEqual(['tagreeve']);
});

test('the build has one entry point', () => {
  const match = /entryPoints:\s*\{([^}]*)\}/.exec(read('scripts/build.ts'));
  expect(match).not.toBeNull();
  expect(match![1]!.split(',').filter((entry) => entry.trim())).toHaveLength(1);
});

const root = fileURLToPath(new URL('..', import.meta.url));
const cacheDir = join(root, 'node_modules/.cache');
mkdirSync(cacheDir, { recursive: true });
const tmp = mkdtempSync(join(cacheDir, 'tagreeve-package-bin-'));
const outdir = join(tmp, 'pkg/dist');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const distCli = join(root, 'dist/cli.js');
const distMtime = existsSync(distCli) ? statSync(distCli).mtimeMs : null;

test('the built CLI prints the web template in both forms', () => {
  execFileSync(process.execPath, ['--experimental-transform-types', fileURLToPath(new URL('./build.ts', import.meta.url)), '--outdir', outdir], { stdio: 'pipe' });
  writeFileSync(join(tmp, 'pkg/package.json'), read('package.json'));
  const cli = join(outdir, 'cli.js');
  const file = read('packages/recorder/src/gtm-templates/web-tag-reporter.tpl');
  expect(execFileSync(process.execPath, [cli, 'template', 'web'], { encoding: 'utf8' })).toBe(file);
  const json = JSON.parse(execFileSync(process.execPath, [cli, 'template', 'web', '--json'], { encoding: 'utf8' })) as { template: string; setup: { publish: boolean } };
  expect(json.template).toBe(file);
  expect(json.setup.publish).toBe(false);
  const built = (name: string) => readFileSync(join(outdir, 'templates', name), 'utf8');
  expect(built('tagreeve-tag-reporter.tpl')).toBe(file);
  expect(built('tagreeve-server-tag-reporter.tpl')).toBe(read('packages/recorder/src/gtm-templates/server-tag-reporter.tpl'));
}, 60_000);

test('the built CLI fails and prints no template when the bundled template is missing', () => {
  const bundled = join(outdir, 'templates/tagreeve-tag-reporter.tpl');
  expect(existsSync(bundled)).toBe(true);
  const decoy = join(tmp, 'recorder/src/gtm-templates/web-tag-reporter.tpl');
  mkdirSync(join(decoy, '..'), { recursive: true });
  writeFileSync(decoy, 'DECOY-SENTINEL-OUTSIDE-PACKAGE');
  expect(existsSync(decoy)).toBe(true);
  rmSync(join(outdir, 'templates'), { recursive: true });
  const result = spawnSync(process.execPath, [join(outdir, 'cli.js'), 'template', 'web'], { encoding: 'utf8' });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain('missing from this install');
  expect(result.stdout + result.stderr).not.toContain('DECOY-SENTINEL');
}, 60_000);

test('the build refuses to empty a source folder or the repo root', () => {
  const fake = realpathSync(mkdtempSync(join(tmpdir(), 'tagreeve-decoy-')));
  mkdirSync(join(fake, 'scripts'), { recursive: true });
  mkdirSync(join(fake, 'packages/cli/src'), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(fake, 'node_modules'));
  copyFileSync(join(root, 'scripts/build.ts'), join(fake, 'scripts/build.ts'));
  writeFileSync(join(fake, 'package.json'), JSON.stringify({ dependencies: {} }));
  for (const dir of ['packages/cli/src', 'scripts', '.']) {
    const sentinel = join(fake, dir, 'SENTINEL');
    writeFileSync(sentinel, 'keep');
    const result = spawnSync(process.execPath, ['--experimental-transform-types', join(fake, 'scripts/build.ts'), '--outdir', join(fake, dir)], { encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('--outdir must');
    expect(existsSync(sentinel)).toBe(true);
  }
  rmSync(fake, { recursive: true, force: true });
}, 60_000);

test.each([
  ['an unrelated folder', []],
  ['a folder that holds only a cli.js', ['cli.js']],
])('the build refuses to empty %s outside the repo', (_name, files) => {
  const fake = realpathSync(mkdtempSync(join(tmpdir(), 'tagreeve-decoy-')));
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'tagreeve-elsewhere-')));
  mkdirSync(join(fake, 'scripts'), { recursive: true });
  mkdirSync(join(fake, 'packages'), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(fake, 'node_modules'));
  copyFileSync(join(root, 'scripts/build.ts'), join(fake, 'scripts/build.ts'));
  writeFileSync(join(fake, 'package.json'), JSON.stringify({ dependencies: {} }));
  const sentinel = join(elsewhere, 'SENTINEL');
  writeFileSync(sentinel, 'keep');
  for (const file of files) writeFileSync(join(elsewhere, file), 'x');
  const result = spawnSync(process.execPath, ['--experimental-transform-types', join(fake, 'scripts/build.ts'), '--outdir', elsewhere], { encoding: 'utf8' });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('--outdir must be empty, missing or a folder that holds a build');
  expect(existsSync(sentinel)).toBe(true);
  rmSync(fake, { recursive: true, force: true });
  rmSync(elsewhere, { recursive: true, force: true });
}, 60_000);

test('the build rebuilds the repo dist from a partial build and refuses other folders that hold only a cli.js', () => {
  const fake = realpathSync(mkdtempSync(join(tmpdir(), 'tagreeve-decoy-')));
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'tagreeve-elsewhere-')));
  const write = (file: string, text: string) => {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
  };
  write(join(fake, 'package.json'), JSON.stringify({ dependencies: {} }));
  write(join(fake, 'packages/cli/src/bin.ts'), 'console.log(1);');
  write(join(fake, 'packages/consent/rules/fixture-site.json'), '{}');
  write(join(fake, 'packages/recorder/src/gtm-templates/web-tag-reporter.tpl'), 'TPL');
  write(join(fake, 'packages/recorder/src/gtm-templates/server-tag-reporter.tpl'), 'SERVER-TPL');
  mkdirSync(join(fake, 'scripts'), { recursive: true });
  copyFileSync(join(root, 'scripts/build.ts'), join(fake, 'scripts/build.ts'));
  mkdirSync(join(fake, 'node_modules/.cache'), { recursive: true });
  for (const entry of readdirSync(join(root, 'node_modules'))) {
    if (entry !== '.cache') symlinkSync(join(root, 'node_modules', entry), join(fake, 'node_modules', entry));
  }
  const build = (...args: string[]) => spawnSync(process.execPath, ['--experimental-transform-types', join(fake, 'scripts/build.ts'), ...args], { encoding: 'utf8' });

  try {
    write(join(fake, 'dist/cli.js'), 'x');
    const rebuilt = build();
    expect(rebuilt.status).toBe(0);
    expect(readFileSync(join(fake, 'dist/cli.js'), 'utf8')).not.toBe('x');
    expect(readFileSync(join(fake, 'dist/templates/tagreeve-tag-reporter.tpl'), 'utf8')).toBe('TPL');
    expect(readFileSync(join(fake, 'dist/templates/tagreeve-server-tag-reporter.tpl'), 'utf8')).toBe('SERVER-TPL');

    const refusedDirs = [join(elsewhere, 'other'), join(elsewhere, 'x/dist'), join(fake, 'node_modules/.cache/other'), join(fake, 'dist/sub')];
    for (const dir of refusedDirs) {
      write(join(dir, 'cli.js'), 'x');
      write(join(dir, 'SENTINEL'), 'keep');
      const refused = build('--outdir', dir);
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain('--outdir must be empty, missing or a folder that holds a build');
      expect(existsSync(join(dir, 'SENTINEL'))).toBe(true);
    }
  } finally {
    rmSync(fake, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  }
}, 60_000);

test('building into a temp folder leaves dist/cli.js as it was', () => {
  const after = existsSync(distCli) ? statSync(distCli).mtimeMs : null;
  expect(after).toBe(distMtime);
});
