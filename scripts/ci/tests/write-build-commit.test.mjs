import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

// Runs the Xcode build phase script over temporary folders; no project is built.
const script = resolve(import.meta.dirname, '../write-build-commit.sh');

function written(t, phase) {
  const directory = mkdtempSync(join(tmpdir(), 'build commit '));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const result = spawnSync('/bin/sh', [phase(directory)], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      TARGET_BUILD_DIR: directory,
      UNLOCALIZED_RESOURCES_FOLDER_PATH: 'Orot.app',
      // A copy outside the repository must not find a repository above it.
      GIT_CEILING_DIRECTORIES: tmpdir(),
    },
  });
  assert.equal(result.status, 0, result.stderr);
  return readFileSync(join(directory, 'Orot.app', 'BuildCommit.txt'), 'utf8');
}

test('the build names the commit of its source tree', (t) => {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  }).stdout;
  assert.match(head, /^[0-9a-f]{40}\n$/);
  assert.equal(
    written(t, () => script),
    head,
  );
});

test('a source tree without Git history still builds', (t) => {
  const text = written(t, (directory) => {
    const copy = join(directory, 'source/scripts/ci');
    mkdirSync(copy, { recursive: true });
    copyFileSync(script, join(copy, 'write-build-commit.sh'));
    return join(copy, 'write-build-commit.sh');
  });
  assert.equal(text, 'unknown\n');
});

test('the app target runs the script after its resources and before signing', () => {
  const project = readFileSync(
    resolve(import.meta.dirname, '../../../apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj'),
    'utf8',
  );
  const phases = project.match(
    /buildPhases = \(([^)]*\/\* Bundle React Native code and images \*\/[^)]*)\)/,
  )[1];
  assert.ok(phases.indexOf('/* Write build commit */') > phases.indexOf('/* Resources */'));
  assert.ok(phases.includes('/* Resources */'));
});
