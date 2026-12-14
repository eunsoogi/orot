import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const verifier = resolve('scripts/ci/verify-oauth-harness-packages.mjs');
const packageLock = 'packages/provider-openai/Package.resolved';
const harnessLock =
  'packages/provider-openai/ios-spike/ChatGPTOAuthSpike.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved';

test('tracked SwiftPM and harness locks have the same pins and the harness uses the resolved scratch', () => {
  execFileSync(process.execPath, [verifier]);
  const { steps } = yaml.load(readFileSync('.github/workflows/ios-oauth-build.yml', 'utf8')).jobs
    .build;
  const resolveStep = steps.find((step) => step.run?.includes('resolve-oauth-packages.sh'));
  const harness = steps.find((step) => step.run?.includes(' ios-oauth-build '));
  assert.match(resolveStep.run, /"\$RUNNER_TEMP\/orot-oauth-tests"/);
  assert.match(harness.run, /source_packages="\$RUNNER_TEMP\/orot-oauth-tests"/);
  assert.match(harness.run, /verify-oauth-harness-packages\.mjs "\$source_packages"/);
  assert.match(harness.run, /fail-on-warning\.mjs -- xcodebuild /);
  assert.match(harness.run, /-clonedSourcePackagesDirPath "\$source_packages"/);
  for (const flag of [
    '-disableAutomaticPackageResolution',
    '-onlyUsePackageVersionsFromResolvedFile',
    '-skipPackageUpdates',
  ]) {
    assert.ok(harness.run.includes(flag));
  }
  assert.ok(steps.indexOf(resolveStep) < steps.indexOf(harness));
});

test('verifier admits only matching offline checkout revisions and both exact pin graphs', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'orot-oauth-harness-pins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scratch = join(root, 'SourcePackages');
  const checkout = join(scratch, 'checkouts', 'synthetic');
  mkdirSync(checkout, { recursive: true });
  function git(...args) {
    return execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  }
  git('init', '-q');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '--allow-empty',
    '--no-gpg-sign',
    '-qm',
    'First synthetic revision',
  );
  const revision = git('rev-parse', 'HEAD');
  const pin = {
    identity: 'synthetic',
    kind: 'remoteSourceControl',
    location: 'https://example.invalid/synthetic.git',
    state: { revision, version: '1.0.0' },
  };
  function lock(path, originHash, pin) {
    const parent = path.slice(0, path.lastIndexOf('/'));
    mkdirSync(join(root, parent), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify({ version: 3, originHash, pins: [pin] }));
  }
  function verify(...args) {
    return spawnSync(process.execPath, [verifier, ...args], { cwd: root, encoding: 'utf8' });
  }
  lock(packageLock, 'package', pin);
  lock(harnessLock, 'harness', pin);
  assert.equal(verify(scratch).status, 0);
  assert.notEqual(verify(join(root, 'fresh')).status, 0);

  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '--allow-empty',
    '--no-gpg-sign',
    '-qm',
    'Second synthetic revision',
  );
  const moved = verify(scratch);
  assert.equal(moved.status, 1);
  assert.match(moved.stderr, /checkout does not match/);

  lock(harnessLock, 'harness', { ...pin, state: { ...pin.state, version: '9.0.0' } });
  const mismatched = verify();
  assert.equal(mismatched.status, 1);
  assert.match(mismatched.stderr, /Package.resolved pins differ/);
});
