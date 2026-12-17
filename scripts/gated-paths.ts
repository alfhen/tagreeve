import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Turns one gate from .github/pipeline.json into a regular expression over
// repo-relative paths. `**/` matches zero or more folders, `/**` at the end
// matches everything below a folder, and `*` and `?` never cross a slash.
// Dot-folders such as .infinitary are matched like any other folder.
export function gateToRegExp(gate: string): RegExp {
  let source = '';
  let i = 0;
  while (i < gate.length) {
    if (gate.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 3;
    } else if (gate.startsWith('/**', i) && i + 3 === gate.length) {
      source += '/.*';
      i += 3;
    } else if (gate.startsWith('**', i)) {
      source += '.*';
      i += 2;
    } else if (gate[i] === '*') {
      source += '[^/]*';
      i += 1;
    } else if (gate[i] === '?') {
      source += '[^/]';
      i += 1;
    } else {
      source += gate[i]!.replace(/[.+^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  return new RegExp(`^${source}$`);
}

export function matchingGates(path: string, gates: readonly string[]): string[] {
  return gates.filter((gate) => gateToRegExp(gate).test(path));
}

export function changedPaths(base: string): string[] {
  const result = spawnSync('git', ['diff', '--name-only', '--no-renames', `${base}...HEAD`], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git diff failed: ${result.stderr.trim()}`);
  return result.stdout.split('\n').filter((line) => line !== '');
}

const gateFile = fileURLToPath(new URL('../.github/pipeline.json', import.meta.url));

export function readGates(file: string = gateFile): string[] {
  const config = JSON.parse(readFileSync(file, 'utf8')) as { gates: string[] };
  return config.gates;
}

function main(argv: string[]): number {
  const base = argv[0];
  if (base === undefined || base === '') {
    console.error('usage: node scripts/gated-paths.ts <base-ref>');
    return 2;
  }
  let hits: { path: string; gate: string }[];
  try {
    const gates = readGates();
    hits = changedPaths(base).flatMap((path) => matchingGates(path, gates).map((gate) => ({ path, gate })));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  for (const hit of hits) console.log(`${hit.path}\t${hit.gate}`);
  return hits.length > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
