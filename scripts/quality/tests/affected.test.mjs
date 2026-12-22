import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { writeChangeRecord } from '../../ci/change-record.mjs';
import { selectAffectedEntries } from '../affected.mjs';
import { getRepositoryRoot } from '../inventory.mjs';

const root = getRepositoryRoot();
const [base, head] = ['a'.repeat(40), 'b'.repeat(40)];
const payload = {
  repository: { default_branch: 'main' },
  pull_request: { base: { ref: 'main', sha: base }, head: { sha: head } },
};
const surface = (path, name = 'typescript') => ({ path, kind: 'surface', surface: name });
const entries = [
  surface('apps/mobile/src/a.ts'),
  surface('apps/mobile/src/b.ts'),
  { path: 'docs/a.md', kind: 'non-code' },
];
const select = (runDiff, eventName = 'pull_request') =>
  selectAffectedEntries(entries, { eventName, payload, runDiff });

test('only changed files reach per-file tools and deleted files leave the selection', () => {
  const changed = select(
    () => 'M\0apps/mobile/src/b.ts\0D\0apps/mobile/src/gone.ts\0M\0docs/a.md\0',
  );
  assert.equal(changed.complete, false);
  assert.deepEqual(changed.entries, [entries[1]]);
  const renamed = select(() => 'R100\0apps/mobile/src/old.ts\0apps/mobile/src/a.ts\0');
  assert.deepEqual(renamed.entries, [entries[0]]);
});

test('an unknown scope checks every file instead of none', () => {
  const missing = () => {
    throw new Error('Change record is missing');
  };
  for (const runDiff of [missing, () => 'M\0apps/mobile/src/a.ts', () => 'M\0.prettierrc.json\0'])
    assert.deepEqual(select(runDiff), { entries, complete: true });
  assert.equal(select(() => 'M\0apps/mobile/src/a.ts\0', 'push').complete, true);
});

test('checks that read other files refuse a narrowed scope', () => {
  for (const [args, message] of [
    [['lint', '--surface', 'shell', '--affected'], /cannot be narrowed: shell/],
    [['lint', '--surface', 'yaml', '--affected'], /cannot be narrowed: yaml/],
    [['lint', '--affected'], /cannot be narrowed: all/],
    [['format:write', '--affected'], /available only for a lint or format check/],
    [['inventory', '--affected'], /available only for a lint or format check/],
  ]) {
    const result = spawnSync(process.execPath, ['scripts/quality/quality.mjs', ...args], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, message);
  }
});

test('a damaged shared record is reported and widens the check', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-affected-'));
  const previous = process.env.OROT_CHANGE_RECORD;
  try {
    process.env.OROT_CHANGE_RECORD = join(directory, 'record.json');
    const scope = () => selectAffectedEntries(entries, { eventName: 'pull_request', payload });
    assert.equal(scope().complete, true);
    writeChangeRecord(
      process.env.OROT_CHANGE_RECORD,
      [`${base}...${head}`],
      'M\0apps/mobile/src/a.ts\0',
    );
    assert.deepEqual(scope().entries, [entries[0]]);
    writeFileSync(process.env.OROT_CHANGE_RECORD, '{');
    assert.equal(scope().complete, true);
  } finally {
    if (previous === undefined) delete process.env.OROT_CHANGE_RECORD;
    else process.env.OROT_CHANGE_RECORD = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test('every enabled ESLint rule comes from a reviewed plugin that reads one file at a time', () => {
  // Before adding a plugin here, confirm that no enabled rule reads imports, types or other files.
  // Otherwise extend the affected files to its dependents or keep the lint surface complete.
  const reviewed = new Set([
    'core',
    '@react-native',
    '@typescript-eslint',
    'eslint-comments',
    'ft-flow',
    'jest',
    'orot-design',
    'react',
    'react-hooks',
    'react-native',
  ]);
  const config = resolve(root, 'apps/mobile/.eslintrc.js');
  for (const file of ['src/layout/AppText.tsx', 'src/layout/AppText.test.js']) {
    const args = ['--filter', '@orot/mobile', 'exec', 'eslint', '--config', config];
    const result = spawnSync(
      'pnpm',
      [...args, '--print-config', resolve(root, 'apps/mobile', file)],
      {
        cwd: root,
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const { parserOptions, rules } = JSON.parse(result.stdout.slice(result.stdout.indexOf('{')));
    // Type-aware rules would need every imported module.
    for (const key of ['project', 'projectService', 'programs'])
      assert.equal(parserOptions[key], undefined, key);
    for (const [name, value] of Object.entries(rules)) {
      if (['off', 0].includes([value].flat()[0])) continue;
      const plugin = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : 'core';
      assert.ok(reviewed.has(plugin), `Unreviewed ESLint plugin: ${name}`);
    }
  }
});

test('local ESLint rules inspect only the file they receive', () => {
  // A rule that loads anything beyond its own helpers could depend on another repository file.
  const plugin = resolve(root, 'apps/mobile/eslint/eslint-plugin-orot-design');
  const sources = readdirSync(plugin, { recursive: true }).filter(
    (path) => path.endsWith('.js') && !path.split('/').includes('node_modules'),
  );
  assert.ok(sources.includes('index.js') && sources.length > 5);
  for (const path of sources) {
    const text = readFileSync(join(plugin, path), 'utf8');
    const source = text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const [, name] of source.matchAll(/\brequire\s*\(\s*([^)]*)\)/g))
      assert.match(name.trim(), /^'\.{1,2}\//, `${path} loads ${name}`);
    assert.doesNotMatch(source, /^import\s|getFilesystem|parserServices/m, path);
  }
});
