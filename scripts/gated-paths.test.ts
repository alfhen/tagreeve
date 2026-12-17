import { describe, expect, it } from 'vitest';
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
