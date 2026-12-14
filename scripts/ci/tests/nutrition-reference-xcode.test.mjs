import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { FIXTURE_DATA_VERSION } from '../../nutrition-reference/fixture.mjs';

// Runs the Xcode build phase script with a synthetic fixture database; nothing is downloaded.
const script = resolve(import.meta.dirname, '../../nutrition-reference/xcode-bundle.sh');

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'nutrition-xcode-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function runPhase(directory, nodeBinary, phase = script) {
  return spawnSync('sh', [phase], {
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

function assertBundledFixture(directory) {
  const path = join(directory, 'Orot.app', 'nutrition-reference.sqlite');
  assert.equal(existsSync(path), true);
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(database.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(
      database.prepare("SELECT value FROM metadata WHERE key = 'dataVersion'").get().value,
      FIXTURE_DATA_VERSION,
    );
    assert.ok(database.prepare('SELECT count(*) AS count FROM food').get().count > 0);
  } finally {
    database.close();
  }
}

test('Xcode bundles the same synthetic SQLite through physical and symlinked checkout paths', (t) => {
  const directory = workspace(t);
  const checkout = join(directory, 'checkout alias');
  symlinkSync(resolve(script, '../../..'), checkout, 'dir');
  const linked = join(checkout, 'scripts/nutrition-reference/xcode-bundle.sh');
  for (const [variant, phase] of [
    ['physical', script],
    ['alias', linked],
  ]) {
    const destination = join(directory, variant);
    const result = runPhase(destination, process.execPath, phase);
    assert.equal(result.status, 0, result.stderr);
    assertBundledFixture(destination);
  }
});

test('a successful Node exit without a resource fails the Xcode build', (t) => {
  const directory = workspace(t);
  const noOutputNode = join(directory, 'node-without-output');
  writeFileSync(noOutputNode, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const result = runPhase(directory, noOutputNode);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^error: nutrition reference database:.*was not written/);
  assert.equal(existsSync(join(directory, 'Orot.app', 'nutrition-reference.sqlite')), false);
});

test('importing the bundler does not process the host CLI arguments', (t) => {
  const directory = workspace(t);
  const out = join(directory, 'unexpected.sqlite');
  const entry = pathToFileURL(resolve(script, '../bundle.mjs')).href;
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `await import(${JSON.stringify(entry)})`,
      '--',
      script,
      '--out',
      out,
    ],
    { encoding: 'utf8', env: { OROT_NUTRITION_REFERENCE_MODE: 'fixture' } },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(existsSync(out), false);
});
