import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { loadCompileInputs } from '../ios-compile-inputs.mjs';
import {
  loadCompileInputs as loadRepositoryInputs,
  selectIosCompile,
} from '../ios-compile-selection.mjs';

const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const prPayload = { pull_request: { base: { sha: BASE }, head: { sha: HEAD } } };
const record = (status, ...paths) => [status, ...paths].join('\0') + '\0';
const select = (inputs, ...records) =>
  selectIosCompile('pull_request', prPayload, { runDiff: () => records.join(''), inputs });

// Added, modified, deleted, and renamed in either direction, as git name-status records.
function changeKinds(path, other) {
  return {
    added: record('A', path),
    modified: record('M', path),
    deleted: record('D', path),
    'renamed away': record('R100', path, other),
    'renamed into': record('R100', other, path),
  };
}

// A minimal repository whose script phase runs a shell script, which runs a Node module that imports
// TypeScript that imports further TypeScript, like the nutrition database phase.
function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'ios-compile-inputs-'));
  const files = {
    'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj':
      'inputPaths = (\n\t\t\t\t"$(SRCROOT)/../../../scripts/phase/run.sh",\n\t\t\t);\n',
    'apps/mobile/package.json': JSON.stringify({ name: 'mobile' }),
    'scripts/phase/run.sh': 'exec "$NODE_BINARY" "$root/scripts/phase/entry.mjs"\n',
    'scripts/phase/entry.mjs': "import { name } from '../../apps/mobile/src/search/name.ts';\n",
    'apps/mobile/src/search/name.ts':
      "import { helper } from './helper.ts';\nexport const name = helper;\n",
    'apps/mobile/src/search/helper.ts':
      "import { deep } from './deep/leaf.ts';\nexport const helper = deep;\n",
    'apps/mobile/src/search/deep/leaf.ts': 'export const deep = 1;\n',
    'apps/mobile/src/search/unrelated.ts': 'export const unrelated = 1;\n',
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test('modules imported recursively by a script-phase module allocate the Mac compile', (t) => {
  const root = fixtureRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const inputs = loadCompileInputs(root);
  for (const path of [
    'apps/mobile/src/search/name.ts',
    'apps/mobile/src/search/helper.ts',
    'apps/mobile/src/search/deep/leaf.ts',
  ])
    for (const [kind, change] of Object.entries(
      changeKinds(path, 'apps/mobile/src/search/moved.ts'),
    ))
      assert.equal(select(inputs, change).compile, true, kind + ' ' + path);
  assert.equal(select(inputs, record('M', 'apps/mobile/src/search/unrelated.ts')).compile, false);
});

test('a module first seen as data is still followed when Node imports it', (t) => {
  const root = fixtureRoot();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // The shell script also names the TypeScript entry as a plain path before Node imports it.
  writeFileSync(
    join(root, 'scripts/phase/run.sh'),
    'cat "$root/apps/mobile/src/search/name.ts"\nexec node "$root/scripts/phase/entry.mjs"\n',
  );
  assert.ok(loadCompileInputs(root).scriptInputs.has('apps/mobile/src/search/deep/leaf.ts'));
});

const inputs = loadRepositoryInputs();
const CLI_CONFIGS = [
  'apps/mobile/react-native.config.js',
  'apps/mobile/react-native.config.cjs',
  'apps/mobile/react-native.config.mjs',
  'apps/mobile/react-native.config.ts',
  'react-native.config.js',
  'packages/domain/react-native.config.js',
  'apps/mobile/.pnpmfile.cjs',
  '.pnpmfile.cjs',
  'apps/mobile/app.config.ts',
  'packages/storage/expo-module.config.json',
  'apps/mobile/ios/Podfile.properties.json',
];

for (const path of CLI_CONFIGS)
  for (const [kind, change] of Object.entries(changeKinds(path, 'apps/mobile/notes/old.txt')))
    test(`${kind} ${path} allocates the Mac compile`, () => {
      assert.equal(select(inputs, change).compile, true);
    });

test('unknown top-level mobile files compile, known JavaScript-only ones do not', () => {
  for (const path of [
    'apps/mobile/babel.config.js',
    'apps/mobile/metro.config.js',
    'apps/mobile/new-tool.json',
  ])
    assert.equal(select(inputs, record('A', path)).compile, true, path);
  for (const path of ['apps/mobile/App.tsx', 'apps/mobile/index.js', 'apps/mobile/jest.config.js'])
    assert.equal(select(inputs, record('M', path)).compile, false, path);
});
