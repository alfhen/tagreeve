import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gateToRegExp, matchingGates, readGates, splitNulPaths } from './gated-paths.ts';

describe('splitNulPaths', () => {
  it('keeps a non-ASCII path whole, so the gate sees it unquoted', () => {
    const output = 'packages/café/package.json\0README.md\0';
    expect(splitNulPaths(output)).toEqual(['packages/café/package.json', 'README.md']);
    expect(matchingGates(splitNulPaths(output)[0]!, readGates())).toEqual(['**/package.json']);
  });
});

describe('gateToRegExp', () => {
  it.each([
    ['.github/**', '.github/workflows/ci.yml', true],
    ['.github/**', 'docs/.github.md', false],
    ['**/package.json', 'package.json', true],
    ['**/package.json', 'packages/cli/package.json', true],
    ['**/package.json', 'packages/cli/package.json.ts', false],
    ['docs/plan-*.md', 'docs/plan-0.13.0.md', true],
    ['docs/plan-*.md', 'docs/plan-0.13.0/notes.md', false],
    ['docs/plan-*.md', 'docs/design.md', false],
    ['.infinitary/**', '.infinitary/settings.json', true],
    ['**/.env*', 'fixtures/site/.env.local', true],
    ['scripts/release.sh', 'scripts/release.sh.bak', false],
  ])('%s against %s matches %s', (gate, path, expected) => {
    expect(gateToRegExp(gate).test(path)).toBe(expected);
  });
});

describe('the real gate list in .github/pipeline.json', () => {
  const gates = readGates();

  it.each([
    ['.infinitary/settings.json', ['.infinitary/**']],
    ['scripts/gated-paths.ts', ['scripts/gated-paths.ts']],
    ['scripts/gated-paths.test.ts', ['scripts/gated-paths.test.ts']],
    ['AGENTS.md', ['AGENTS.md']],
    ['docs/plan-0.13.0.md', ['docs/plan-*.md']],
    ['.github/workflows/ci.yml', ['.github/**']],
    ['packages/cli/package.json', ['**/package.json']],
    ['README.md', []],
    ['packages/cli/src/cli.ts', []],
  ])('%s is gated by %j', (path, expected) => {
    expect(matchingGates(path, gates)).toEqual(expected);
  });
});

describe('gated-paths.ts reads the gates at the base ref', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gated-paths-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const identity = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' };
  const git = (...args: string[]): string => {
    const run = spawnSync('git', args, { cwd: dir, env: { ...process.env, ...identity }, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
    return run.stdout.trim();
  };
  const gatesFile = (gates: string[]): string => `${JSON.stringify({ gates, knownFlakes: [], ciChecks: ['check'], autoRelease: false })}\n`;
  const write = (path: string, text: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  };

  git('init', '-q', '-b', 'main');
  write('.github/pipeline.json', gatesFile(['.github/**', 'AGENTS.md']));
  write('AGENTS.md', 'rules\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');

  git('checkout', '-q', '-b', 'remove-gate');
  write('.github/pipeline.json', gatesFile(['AGENTS.md']));
  git('commit', '-q', '-am', 'drop the .github gate');

  git('checkout', '-q', '-b', 'readme-only', 'main');
  write('README.md', 'hello\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'readme');

  const run = (base: string) => {
    const out = spawnSync(process.execPath, [join(import.meta.dirname, 'gated-paths.ts'), base], { cwd: dir, encoding: 'utf8' });
    return { status: out.status, stdout: out.stdout, stderr: out.stderr };
  };

  it('flags the edit that removes a gate, against the gate the base still lists', () => {
    git('checkout', '-q', 'remove-gate');
    expect(run('main')).toMatchObject({ status: 1, stdout: '.github/pipeline.json\t.github/**\n' });
  });

  it('exits 0 and prints nothing for a change that touches no gated path', () => {
    git('checkout', '-q', 'readme-only');
    expect(run('main')).toMatchObject({ status: 0, stdout: '' });
  });

  it('exits 2 when the base ref has no gate list', () => {
    git('checkout', '-q', 'remove-gate');
    expect(run('no-such-ref')).toMatchObject({ status: 2 });
  });
});
