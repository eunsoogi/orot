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
import { pathToFileURL } from 'node:url';
import { iosTestConfig } from '../ios-test-config.mjs';
import { registerRuntimeDiskImage } from '../ios-test-runtime-disk-image.mjs';

const script = resolve(import.meta.dirname, '../prepare-ios-test-runtime.sh');
const register = resolve(import.meta.dirname, '../ios-test-runtime-disk-image.mjs');
const config = iosTestConfig('speech');
const [downloaded, otherBuild, otherRuntime, replaced] = ['a', 'b', 'c', 'd'].map(
  (digit) => '11111111-2222-4333-8444-' + digit.repeat(12),
);

// Like Xcode 27, the fake registers its own cryptex install even when it exports the bundle.
const xcodebuild = `#!/usr/bin/env bash
set -eu
echo "xcodebuild $*" >> "$STATE/calls"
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
echo "xcrun $*" >> "$STATE/calls"
kind=''
[[ ! -f "$STATE/kind" ]] || kind="$(cat "$STATE/kind")"
case "$*" in
  'simctl list runtimes --json')
    [[ -n "$kind" ]] || { printf '{"runtimes":[]}'; exit 0; }
    printf '{"runtimes":[{"identifier":"${config.runtime}","isAvailable":true,"buildversion":"%s"}]}' "\${BUILD:-23C54}" ;;
  'simctl runtime list -j')
    [[ -n "$kind" ]] || { printf '{}'; exit 0; }
    printf '{"${downloaded}":{"identifier":"${downloaded}","runtimeIdentifier":"${config.runtime}","build":"23C54","state":"Ready","kind":"%s"}}' "$kind" ;;
  'simctl runtime delete ${downloaded}') rm "$STATE/kind" ;;
  'simctl runtime add --move '*) [[ -z "$kind" && -f "$5" ]]; rm "$5"; printf 'Disk Image' > "$STATE/kind" ;;
  *) exit 64 ;;
esac
`;

function provision(context, { installed, command = ['bash', script, 'speech'], ...env } = {}) {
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
  const result = spawnSync(command[0], command.slice(1), {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_ACTIONS: 'true',
      RUNNER_ENVIRONMENT: 'github-hosted',
      RUNNER_TEMP: temp,
      STATE: state,
      ...env,
    },
  });
  const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
  return { ...result, kind: read(kind), calls: read(join(state, 'calls')) };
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

for (const [name, command] of [
  ['the provisioning script', ['bash', script, 'speech']],
  ['the registration command', [process.execPath, register, '/image.dmg']],
  [
    'the registration function',
    [
      process.execPath,
      '--input-type=module',
      '-e',
      `import { registerRuntimeDiskImage } from ${JSON.stringify(pathToFileURL(register).href)};
      await registerRuntimeDiskImage('/image.dmg', ${JSON.stringify(config)});`,
    ],
  ],
])
  test(`${name} calls no Apple command on a local or self-hosted Mac`, (t) => {
    for (const [GITHUB_ACTIONS, RUNNER_ENVIRONMENT] of [
      ['true', 'self-hosted'],
      ['', ''],
      ['', 'github-hosted'],
      ['true', ''],
    ]) {
      const result = provision(t, { command, GITHUB_ACTIONS, RUNNER_ENVIRONMENT });
      assert.equal(result.calls, null);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /restricted to a GitHub-hosted runner/);
    }
  });

/** A daemon that registers the asset again for a number of deletes, beside another build and another runtime. */
function daemon({ returns = 0, kind = 'Disk Image', identifier = downloaded }) {
  const row = { runtimeIdentifier: config.runtime, build: config.runtimeBuild, state: 'Ready' };
  const others = [
    { ...row, identifier: otherBuild, build: '23C52', path: '/other-build' },
    { ...row, identifier: otherRuntime, runtimeIdentifier: 'iOS-27', path: '/other' },
  ];
  const state = { deleted: [], calls: 0, waits: 0, asset: true };
  let current = { ...row, identifier, kind: 'Patchable Cryptex Disk Image', path: '/asset' };
  const run = (command, target) => {
    state.calls++;
    if (command === 'list') return JSON.stringify([...others, ...(current ? [current] : [])]);
    if (command === 'delete') {
      state.deleted.push(target);
      if (returns-- > 0) throw new Error('deferred');
      current = null;
      state.asset = false;
    } else if (command === 'add') current = { ...row, identifier: replaced, kind };
    return '';
  };
  return { state, run, exists: () => state.asset, wait: () => state.waits++ };
}

test('a deferred delete is repeated for this runtime only', async () => {
  const { state, ...deps } = daemon({ returns: 2 });
  await registerRuntimeDiskImage('/image.dmg', config, deps);
  assert.deepEqual(state.deleted, [downloaded, downloaded, downloaded]);
  assert.equal(state.waits, 2);
  assert.equal(state.asset, false);
});

test('a missing build deletes nothing, and the pinned build leaves build 23C52 alone', async () => {
  for (const runtimeBuild of [undefined, null, '']) {
    const { state, ...deps } = daemon({});
    await assert.rejects(
      registerRuntimeDiskImage('/image.dmg', { ...config, runtimeBuild }, deps),
      /requires one pinned runtime build/,
    );
    assert.equal(state.calls, 0);
  }
  const { state, ...deps } = daemon({});
  await registerRuntimeDiskImage('/image.dmg', config, deps);
  assert.deepEqual(state.deleted, [downloaded]);
});

test('a registration without an exact identifier is not deleted', async () => {
  for (const identifier of ['all', '--unusable', '', null]) {
    const { state, ...deps } = daemon({ identifier });
    await assert.rejects(
      registerRuntimeDiskImage('/image.dmg', config, deps),
      /no exact identifier/,
    );
    assert.deepEqual(state.deleted, []);
  }
});

test('a runtime that stays registered or returns as a cryptex fails the preparation', async () => {
  const { state, ...stuck } = daemon({ returns: Infinity });
  await assert.rejects(registerRuntimeDiskImage('/image.dmg', config, stuck), /still registered/);
  assert.equal(state.waits, 29);
  const cryptex = daemon({ kind: 'Patchable Cryptex Disk Image' });
  await assert.rejects(
    registerRuntimeDiskImage('/image.dmg', config, cryptex),
    /not registered once/,
  );
});
