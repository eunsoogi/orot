import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { iosTestConfig } from '../ios-test-config.mjs';
import { registerRuntimeDiskImage } from '../ios-test-runtime-disk-image.mjs';

const script = resolve(import.meta.dirname, '../prepare-ios-test-runtime.sh');
const config = iosTestConfig('speech');

// Like Xcode 27, the fake registers its own cryptex install even when it exports the bundle.
const xcodebuild = `#!/usr/bin/env bash
set -eu
[[ "$1 $2 $3 $4" == '-downloadPlatform iOS -buildVersion 23C54' ]]
target=''
while (($#)); do [[ "$1" == -exportPath ]] && target="$2"; shift; done
printf 'Patchable Cryptex Disk Image' > "$STATE/kind"
[[ -n "$target" ]] || exit 0
for ((i = 0; i < \${EXPORTS:-1}; i++)); do
  mkdir -p "$target/runtime-$i.exportedBundle/Restore"
  truncate -s 101M "$target/runtime-$i.exportedBundle/Restore/runtime.dmg"
done
`;
const xcrun = `#!/usr/bin/env bash
set -eu
kind=''
[[ ! -f "$STATE/kind" ]] || kind="$(cat "$STATE/kind")"
case "$*" in
  'simctl list runtimes --json')
    [[ -n "$kind" ]] || { printf '{"runtimes":[]}'; exit 0; }
    printf '{"runtimes":[{"identifier":"${config.runtime}","isAvailable":true,"buildversion":"%s"}]}' "\${BUILD:-23C54}" ;;
  'simctl runtime list -j')
    [[ -n "$kind" ]] || { printf '{}'; exit 0; }
    printf '{"A":{"identifier":"A","runtimeIdentifier":"${config.runtime}","build":"23C54","state":"Ready","kind":"%s"}}' "$kind" ;;
  'simctl runtime delete A') rm "$STATE/kind" ;;
  'simctl runtime add --move '*) [[ -z "$kind" && -f "$5" ]]; rm "$5"; printf 'Disk Image' > "$STATE/kind" ;;
  *) exit 64 ;;
esac
`;

function provision(context, { installed, ...env } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ios-test-runtime-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const [bin, state, temp] = ['bin', 'state', 'temp'].map((name) => join(root, name));
  for (const path of [bin, state, temp]) mkdirSync(path);
  for (const [name, text] of Object.entries({ xcodebuild, xcrun })) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  const kind = join(state, 'kind');
  if (installed) writeFileSync(kind, installed);
  const result = spawnSync('bash', [script, 'speech'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_ACTIONS: 'true',
      RUNNER_TEMP: temp,
      STATE: state,
      ...env,
    },
  });
  return { ...result, kind: existsSync(kind) ? readFileSync(kind, 'utf8') : null };
}

test('a downloaded voice runtime ends as a plain disk image that macOS never remounts', (t) => {
  const result = provision(t);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.kind, 'Disk Image');
});

test('an unclear export stops before a registration changes', (t) => {
  for (const EXPORTS of ['0', '2']) {
    const result = provision(t, { EXPORTS });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected one exported iOS 26\.2 disk image; found [02]/);
    assert.equal(result.kind, 'Patchable Cryptex Disk Image');
  }
});

test('an installed runtime is left as it is, and another build is refused', (t) => {
  assert.equal(provision(t, { installed: 'Existing' }).kind, 'Existing');
  const drift = provision(t, { installed: 'Existing', BUILD: '23C52' });
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /Expected iOS 26\.2 build 23C54; found 23C52/);
});

/** A daemon that registers the asset again for a number of deletes, beside a runtime of another build. */
function daemon({ returns, added = 'Disk Image' }) {
  const other = { identifier: 'B', runtimeIdentifier: 'iOS-27', build: '24A1', path: '/other' };
  const row = { runtimeIdentifier: config.runtime, build: config.runtimeBuild, state: 'Ready' };
  const state = { deleted: [], waits: 0, asset: true };
  let current = { ...row, identifier: 'A', kind: 'Patchable Cryptex Disk Image', path: '/asset' };
  const run = (command, target) => {
    if (command === 'list')
      return JSON.stringify(current ? { A: current, B: other } : { B: other });
    if (command === 'delete') {
      state.deleted.push(target);
      if (returns-- > 0) throw new Error('deferred');
      current = null;
      state.asset = false;
    } else if (command === 'add') current = { ...row, identifier: 'C', kind: added };
    return '';
  };
  return { state, run, exists: () => state.asset, wait: () => state.waits++ };
}

test('a deferred delete is repeated for this runtime only', async () => {
  const { state, ...deps } = daemon({ returns: 2 });
  await registerRuntimeDiskImage('/image.dmg', config, deps);
  assert.deepEqual(state, { deleted: ['A', 'A', 'A'], waits: 2, asset: false });
});

test('a runtime that stays registered or returns as a cryptex fails the preparation', async () => {
  const { state, ...stuck } = daemon({ returns: Infinity });
  await assert.rejects(registerRuntimeDiskImage('/image.dmg', config, stuck), /still registered/);
  assert.equal(state.waits, 29);
  const { state: _, ...cryptex } = daemon({ returns: 0, added: 'Patchable Cryptex Disk Image' });
  await assert.rejects(
    registerRuntimeDiskImage('/image.dmg', config, cryptex),
    /not registered once/,
  );
});
