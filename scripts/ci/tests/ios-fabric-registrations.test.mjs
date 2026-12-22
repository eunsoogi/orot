import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fabricRegistrationReceipt } from '../verify-ios-fabric-registrations.mjs';

import { mapping, provider } from './fixtures/ios-fabric-provider.mjs';

test('requires known mappings but accepts unrelated count changes', () => {
  const base = fabricRegistrationReceipt(provider(mapping));
  const extra = '@"ExtraView": NSClassFromString(@"ExtraClass"), // @scope/extra';
  const next = fabricRegistrationReceipt(provider([...mapping, extra]));
  assert.equal(base.count, mapping.length);
  assert.equal(next.count, mapping.length + 1);
  assert.notEqual(base.sha256, next.sha256);
});

test('fails closed on absent, empty or ambiguous generated dictionaries', () => {
  assert.throws(
    () => fabricRegistrationReceipt(''),
    /Unexpected generated Fabric provider structure/,
  );
  assert.throws(() => fabricRegistrationReceipt(provider([])), /Empty/);
  assert.throws(
    () => fabricRegistrationReceipt(provider(mapping).repeat(2)),
    /Malformed Fabric registration/,
  );
});

test('rejects repeated, malformed, missing and incorrectly owned registrations', () => {
  assert.throws(() => fabricRegistrationReceipt(provider([...mapping, mapping[0]])), /Duplicate/);
  assert.throws(() => fabricRegistrationReceipt(provider([...mapping, '// decoy'])), /Malformed/);
  assert.throws(
    () => fabricRegistrationReceipt(provider(mapping.slice(1))),
    /required Fabric registration: RNSScreen/,
  );
  assert.throws(
    () =>
      fabricRegistrationReceipt(
        provider(mapping.map((line) => line.replace('RNSScreenView', 'OtherClass'))),
      ),
    /required Fabric registration: RNSScreen/,
  );
  assert.throws(
    () =>
      fabricRegistrationReceipt(
        provider(mapping.map((line) => line.replace('react-native-screens', 'unrelated-owner'))),
      ),
    /required Fabric registration: RNSScreen/,
  );
});

test('rejects an iOS Fabric provider missing the exact app-owned Schedule anchor', () => {
  const expected = /required Fabric registration: OrotScheduleAnchorCommit/;
  assert.throws(
    () =>
      fabricRegistrationReceipt(
        provider(mapping.filter((line) => !line.includes('OrotScheduleAnchorCommit'))),
      ),
    expected,
  );
  for (const [from, to] of [
    ['OrotScheduleAnchorCommitMarker', 'OtherMarker'],
    ['@orot/mobile', 'other-package'],
  ]) {
    assert.throws(
      () => fabricRegistrationReceipt(provider(mapping.map((line) => line.replace(from, to)))),
      expected,
    );
  }
});

test('requires the exact app-owned native timeline even before activation', () => {
  const expected = /required Fabric registration: OrotScheduleTimeline/;
  const without = mapping.filter((line) => !line.includes('OrotScheduleTimeline'));
  assert.throws(() => fabricRegistrationReceipt(provider(without)), expected);
  for (const mappingLine of [
    '@"OrotScheduleTimeline": NSClassFromString(@"Unrelated"), // @orot/mobile',
    '@"OrotScheduleTimeline": NSClassFromString(@"OrotScheduleTimelineComponent"), // wrong-library',
  ]) {
    assert.throws(() => fabricRegistrationReceipt(provider([...without, mappingLine])), expected);
  }
});

test('requires the app-owned reading order container', () => {
  assert.throws(
    () =>
      fabricRegistrationReceipt(
        provider(mapping.filter((line) => !line.includes('OrotReadingOrder'))),
      ),
    /required Fabric registration: OrotReadingOrder/,
  );
});

test('rejects comment, inactive preprocessor and alternate method decoys', () => {
  const actual = provider(mapping);
  const empty = provider([]);
  assert.throws(() => fabricRegistrationReceipt('/*\n' + actual + '*/\n'), /structure/);
  assert.throws(() => fabricRegistrationReceipt('#if 0\n' + actual + '#endif\n'), /structure/);
  assert.throws(() => fabricRegistrationReceipt(empty + '/*\n' + actual + '*/\n'), /structure/);
  assert.throws(
    () =>
      fabricRegistrationReceipt(
        actual.replace('thirdPartyFabricComponents', 'decoyFabricComponents'),
      ),
    /structure/,
  );
  assert.throws(
    () =>
      fabricRegistrationReceipt(
        actual.replace(
          '    thirdPartyComponents = @{',
          '    /* disabled */ thirdPartyComponents = @{',
        ),
      ),
    /structure/,
  );
  assert.throws(
    () => fabricRegistrationReceipt(provider(['#if 0', ...mapping, '#endif'])),
    /Malformed/,
  );
});

test('canonical app-host build verifies the generated source only after successful Xcode', () => {
  const wrapper = readFileSync(new URL('../build-ios-tests.mjs', import.meta.url), 'utf8');
  assert.equal(wrapper.match(/verifyIosFabricProvider\(\);/g)?.length, 1);
  const guard =
    /if \(xcodeStatus === 0\) \{\s*verifyIosEagerModules\(\);\s*verifyIosFabricProvider\(\);\s*\}/;
  assert.match(wrapper, guard);
  assert.ok(wrapper.indexOf('await new Promise') < wrapper.search(guard));
});

test('canonical Pods preparation refuses app-only generated Fabric after a successful install', () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-fabric-pods-'));
  try {
    const mobile = join(root, 'apps/mobile');
    const providerFolder = join(mobile, 'ios/build/generated/ios/ReactCodegen');
    const checkerFolder = join(root, 'scripts/ci');
    mkdirSync(providerFolder, { recursive: true });
    mkdirSync(checkerFolder, { recursive: true });
    const checker = 'verify-ios-fabric-registrations.mjs';
    writeFileSync(
      join(checkerFolder, checker),
      readFileSync(new URL('../' + checker, import.meta.url)),
    );
    const script = readFileSync(new URL('../prepare-ios-pods.sh', import.meta.url), 'utf8');
    const mobilePackage = JSON.parse(readFileSync('apps/mobile/package.json', 'utf8'));
    assert.equal(mobilePackage.scripts['ios:pods'], 'bash ../../scripts/ci/prepare-ios-pods.sh');
    writeFileSync(join(checkerFolder, 'prepare-ios-pods.sh'), script);
    const run = (entries) =>
      spawnSync(
        'bash',
        [
          '-c',
          'pod() { [[ "$*" = "install --project-directory=ios --deployment" ]] || return 7; printf "%s" "$PROVIDER_SOURCE" > ios/build/generated/ios/ReactCodegen/RCTThirdPartyComponentsProvider.mm; }; source ../../scripts/ci/prepare-ios-pods.sh --deployment',
        ],
        {
          cwd: mobile,
          env: { ...process.env, PROVIDER_SOURCE: provider(entries) },
          encoding: 'utf8',
        },
      );
    const healthy = run(mapping);
    assert.equal(healthy.status, 0, healthy.stderr);
    assert.match(healthy.stdout, /Verified iOS Fabric registrations/);
    const appOnly = run(mapping.filter((line) => line.includes('@orot/mobile')));
    assert.equal(appOnly.status, 1, appOnly.stderr);
    assert.match(appOnly.stderr, /required Fabric registration: RNSScreen/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
