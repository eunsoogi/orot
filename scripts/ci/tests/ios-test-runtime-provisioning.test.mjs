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

const script = resolve(import.meta.dirname, '../prepare-ios-test-runtime.sh');

// The fakes keep one registration. Xcode registers its own install as a cryptex on a plain disk image mount.
const xcodebuild = `#!/usr/bin/env bash
set -eu
[[ "$1 $2 $3 $4" == '-downloadPlatform iOS -buildVersion 23C54' ]]
target=''
while (($#)); do [[ "$1" == -exportPath ]] && target="$2"; shift; done
if [[ -z "$target" ]]; then printf 'Cryptex Disk Image' > "$STATE/kind"; exit 0; fi
for ((i = 0; i < \${EXPORTS:-1}; i++)); do printf '23C54' > "$target/runtime-$i.dmg"; done
`;
const xcrun = `#!/usr/bin/env bash
set -eu
case "$*" in
  'simctl list runtimes --json')
    if [[ -f "$STATE/kind" ]]; then
      printf '{"runtimes":[{"identifier":"com.apple.CoreSimulator.SimRuntime.iOS-26-2","isAvailable":true,"buildversion":"%s"}]}' "\${BUILD:-23C54}"
    else printf '{"runtimes":[]}'; fi ;;
  'simctl runtime add --move '*) [[ -f "$5" ]]; rm "$5"; printf 'Disk Image' > "$STATE/kind" ;;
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

test('a downloaded voice runtime is registered as a plain disk image that macOS never remounts', (t) => {
  const result = provision(t);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.kind, 'Disk Image');
});

test('an unclear export stops before a runtime is registered', (t) => {
  for (const EXPORTS of ['0', '2']) {
    const result = provision(t, { EXPORTS });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected one exported iOS 26\.2 disk image/);
    assert.equal(result.kind, null);
  }
});

test('an installed runtime is left as it is, and another build is refused', (t) => {
  assert.equal(provision(t, { installed: 'Existing' }).kind, 'Existing');
  const drift = provision(t, { installed: 'Existing', BUILD: '23C52' });
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /Expected iOS 26\.2 build 23C54; found 23C52/);
});
