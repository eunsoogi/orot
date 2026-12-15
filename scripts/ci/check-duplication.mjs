#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = resolve(root, 'artifacts/duplication');
const args = process.argv.slice(2);
const all = args.length === 1 && args[0] === '--all';
const base = args.length === 2 && args[0] === '--base' ? args[1] : undefined;
if (!all && (!base || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(base))) {
  throw new Error('Usage: node scripts/ci/check-duplication.mjs --base <commit> | --all');
}

const run = (program, argv, options = {}) => execFileSync(program, argv, { cwd: root, ...options });

// Always compare the whole product corpus so copies from untouched files remain visible.
// The scoped report marks changed-file pairs without narrowing the detector's input.
const changed = base
  ? new Set(
      run('git', ['diff', '--name-only', '--diff-filter=ACMRT', '-z', base, '--'], {
        encoding: 'utf8',
      })
        .split('\0')
        .filter(Boolean),
    )
  : undefined;
mkdirSync(output, { recursive: true });
run('pnpm', ['exec', 'jscpd', '--config', '.jscpd.json', '--output', output, '.'], {
  stdio: 'inherit',
});

function filePath(name) {
  return isAbsolute(name) ? relative(root, name) : name.replace(/^\.\//, '');
}

const report = JSON.parse(readFileSync(resolve(output, 'jscpd-report.json'), 'utf8'));
const pairs = report.duplicates.filter(
  ({ firstFile, secondFile }) =>
    !changed || changed.has(filePath(firstFile.name)) || changed.has(filePath(secondFile.name)),
);
const locations = pairs.map(({ firstFile, secondFile }) =>
  [firstFile, secondFile].map(({ name, start, end }) => ({
    path: filePath(name),
    start,
    end,
  })),
);
writeFileSync(resolve(output, 'scope.json'), JSON.stringify({ base, locations }, null, 2) + '\n');
console.log(
  `Duplication report: ${locations.length} in-scope clone pairs, ${report.duplicates.length} total.`,
);
