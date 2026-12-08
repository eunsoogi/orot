import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

// Runs the Xcode build phase script with a synthetic fixture database; nothing is downloaded.
const script = resolve(import.meta.dirname, '../../nutrition-reference/xcode-bundle.sh');

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'nutrition-xcode-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function runPhase(directory, nodeBinary) {
  return spawnSync('sh', [script], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      NODE_BINARY: nodeBinary,
      OROT_NUTRITION_REFERENCE_MODE: 'fixture',
      TARGET_BUILD_DIR: directory,
      UNLOCALIZED_RESOURCES_FOLDER_PATH: 'Orot.app',
    },
  });
}

test('a missing or too old Node.js stops the build with an Xcode error line', (t) => {
  const directory = workspace(t);
  // Stands in for Node.js 22.12, which has no node:sqlite: it fails the version probe.
  const oldNode = join(directory, 'node-22.12');
  writeFileSync(
    oldNode,
    '#!/bin/sh\nif [ "$1" = "--version" ]; then echo v22.12.0; exit 0; fi\nexit 1\n',
  );
  chmodSync(oldNode, 0o755);
  for (const nodeBinary of [join(directory, 'missing-node'), oldNode, '']) {
    const result = runPhase(directory, nodeBinary);
    assert.equal(result.status, 1, nodeBinary);
    assert.match(result.stderr, /^error: nutrition reference database: /, nodeBinary);
  }
  assert.equal(existsSync(join(directory, 'Orot.app')), false);
});

test('a current Node.js writes the database into the app resources', (t) => {
  const directory = workspace(t);
  const result = runPhase(directory, process.execPath);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(directory, 'Orot.app', 'nutrition-reference.sqlite')), true);
});
