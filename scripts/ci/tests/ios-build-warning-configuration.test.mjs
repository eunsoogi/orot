import assert from 'node:assert/strict';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import test from 'node:test';

// Keep the historical Xcode configuration warnings covered without invoking Xcode in CI.
test('production simulator build passes Xcode a generic destination', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-generic-simulator-destination-'));
  const capture = join(directory, 'arguments.txt');
  const executable = join(directory, 'xcodebuild');
  try {
    // Use a standalone checkout-shaped fixture so the fake build never writes
    // an app into the repository's real or cached DerivedData.
    const scripts = join(directory, 'scripts', 'ci');
    mkdirSync(scripts, { recursive: true });
    for (const name of [
      'build-ios-simulator-app.sh',
      'fail-on-warning.mjs',
      'warning-marker-scanner.mjs',
      'local-model-artifact-policy.mjs',
    ])
      copyFileSync(resolve('scripts/ci', name), join(scripts, name));
    execFileSync('git', ['init', '-q', directory]);
    writeFileSync(
      executable,
      [
        '#!/bin/sh',
        'set -eu',
        'printf \'%s\\n\' "$@" > "$OROT_XCODE_ARGUMENTS"',
        'if [ "${OROT_CREATE_APP:-0}" = "1" ]; then',
        '  mkdir -p apps/mobile/ios/build-production/Build/Products/Debug-iphonesimulator/Orot.app',
        'fi',
        '',
      ].join('\n'),
    );
    chmodSync(executable, 0o755);
    const environment = {
      ...process.env,
      PATH: `${directory}:${process.env.PATH}`,
      OROT_XCODE_ARGUMENTS: capture,
    };
    delete environment.GITHUB_ACTIONS;
    const build = (createApp) =>
      spawnSync('bash', ['scripts/ci/build-ios-simulator-app.sh', 'build'], {
        cwd: directory,
        encoding: 'utf8',
        env: { ...environment, OROT_CREATE_APP: createApp ? '1' : '0' },
      });

    const missing = build(false);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /ENOENT[^\n]*Debug-iphonesimulator\/Orot\.app/u);

    const result = build(true);
    assert.equal(result.status, 0, result.stderr);
    const capturedArguments = readFileSync(capture, 'utf8').trim().split('\n');
    assert.equal(
      capturedArguments[capturedArguments.indexOf('-destination') + 1],
      'generic/platform=iOS Simulator',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('app Info.plist omits the empty unused location usage description', () => {
  const info = readFileSync(resolve('apps/mobile/ios/OrotMobile/Info.plist'), 'utf8');
  assert.doesNotMatch(info, /<key>NSLocationWhenInUseUsageDescription<\/key>/);
});

test('background modes keep CallKit VoIP and audio and add the daily backup task', () => {
  const info = readFileSync(resolve('apps/mobile/ios/OrotMobile/Info.plist'), 'utf8');
  const modes = /<key>UIBackgroundModes<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(info)?.[1] ?? '';
  assert.deepEqual(
    [...modes.matchAll(/<string>([^<]+)<\/string>/g)].map(([, mode]) => mode),
    ['audio', 'processing', 'voip'],
  );
});

test('shared test scheme uses dependency-ordered buildables', () => {
  const scheme = readFileSync(
    resolve('apps/mobile/ios/OrotMobile.xcodeproj/xcshareddata/xcschemes/OrotTests.xcscheme'),
    'utf8',
  );
  assert.match(scheme, /parallelizeBuildables\s*=\s*"YES"/);
  assert.match(scheme, /buildImplicitDependencies\s*=\s*"YES"/);
});
