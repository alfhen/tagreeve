import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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

// -z keeps paths unquoted. Without it git quotes names with non-ASCII or quote
// characters, and the quotes stop every gate from matching such a file.
export function splitNulPaths(output: string): string[] {
  return output.split('\0').filter((path) => path !== '');
}

export function changedPaths(base: string): string[] {
  const result = spawnSync('git', ['diff', '--name-only', '-z', '--no-renames', `${base}...HEAD`], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git diff failed: ${result.stderr.trim()}`);
  return splitNulPaths(result.stdout);
}

const gateFile = fileURLToPath(new URL('../.github/pipeline.json', import.meta.url));

export function readGates(file: string = gateFile): string[] {
  const config = JSON.parse(readFileSync(file, 'utf8')) as { gates: string[] };
  return config.gates;
}

// The gates come from the base ref, not the head: a change that removes a gate
// must still be reported for its own edit to .github/pipeline.json.
export function gatesAt(base: string): string[] {
  const result = spawnSync('git', ['show', `${base}:.github/pipeline.json`], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`no .github/pipeline.json at ${base}: ${result.stderr.trim()}`);
  return (JSON.parse(result.stdout) as { gates: string[] }).gates;
}

function main(argv: string[]): number {
  const base = argv[0];
  if (base === undefined || base === '') {
    console.error('usage: node scripts/gated-paths.ts <base-ref>');
    return 2;
  }
  let hits: { path: string; gate: string }[];
  try {
    const gates = gatesAt(base);
    hits = changedPaths(base).flatMap((path) => matchingGates(path, gates).map((gate) => ({ path, gate })));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  for (const hit of hits) console.log(`${hit.path}\t${hit.gate}`);
  return hits.length > 0 ? 1 : 0;
}

const isEntry = process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isEntry) process.exit(main(process.argv.slice(2)));
