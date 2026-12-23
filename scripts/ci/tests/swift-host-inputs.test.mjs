import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutFiles } from '../repository-files.mjs';
import { swiftHostInputs } from '../swift-host-inputs.mjs';
import { selectChecksForPaths } from '../changed-paths-select.mjs';
import { hostReason, isHostInput } from '../swift-host-selection.mjs';
import { PROJECT } from './fixtures/xcode-project.mjs';

const checkout = checkoutFiles('.');
const RUNNER = 'scripts/tests/native-swift-regressions-host.sh';
const UI = 'apps/mobile/ios/OrotUITests/';
const UNREAD = UI + 'ManualHistoryUITests.swift';
/** Append text to one checked-out file and derive the host inputs again. */
const inputsWith = (path, added) =>
  swiftHostInputs({
    ...checkout,
    readFile: (name) => checkout.readFile(name) + (name === path ? '\n' + added : ''),
  });

test('the host skips test sources, project metadata and tools it does not read', () => {
  const inputs = swiftHostInputs(checkout);
  for (const path of [
    UNREAD,
    PROJECT,
    'scripts/ci/ios-test-inventory.mjs',
    'scripts/ci/compile-ios-app.sh',
    '.github/actions/ios-native-toolchain/action.yml',
  ])
    assert.equal(isHostInput(path, inputs), false, path);
  for (const path of [
    // The runner names these two with a shell brace list.
    UI + 'FormScrollGeometry.swift',
    UI + 'FormScrollTopOcclusion.swift',
    'apps/mobile/ios/OrotTestSupport/OrotFailFastTestCase.swift',
    'apps/mobile/ios/OrotMobile/AppDelegate.swift',
    'apps/mobile/ios/OrotIntegrationTests/NavigationFadeIntegrationTests.m',
    UI + 'RemovedUITests.swift',
    RUNNER,
    'scripts/ci/run-command.sh',
    'scripts/ci/suppress-hosted-spotlight.mjs',
    'scripts/ci/main-run-history.mjs',
    '.github/actions/ios-host-bootstrap/action.yml',
    '.github/workflows/unit-test.yml',
  ])
    assert.equal(isHostInput(path, inputs), true, path);
});

test('a host test that starts reading a file makes it an input', () => {
  for (const added of [
    `swiftc "$root/${UNREAD}"`,
    'for source in Other ManualHistoryUITests; do cat "$ui/$source.swift"; done',
    `swiftc ${UI}Manual{History,Other}UITests.swift`,
    `swiftc ${UI}ManualHistory*.swift`,
    `swiftc ${UI}*.swift`,
  ])
    assert.equal(isHostInput(UNREAD, inputsWith(RUNNER, added)), true, added);
  assert.equal(isHostInput(PROJECT, inputsWith(RUNNER, 'plutil OrotMobile.xcodeproj')), true);
  const tool = 'scripts/ci/ios-test-inventory.mjs';
  assert.equal(isHostInput(tool, inputsWith(RUNNER, `node ${tool}`)), true);
});

test('reads that cannot be bounded keep the whole trees', () => {
  for (const added of [
    'find "$root/apps/mobile/ios" -name "*Tests.swift"',
    'swiftc "$ui/Manual${kind}UITests.swift"',
    'swiftc "$ui/${kind}UITests.swift"',
    'node "scripts/ci/$tool.mjs"',
  ])
    assert.throws(() => inputsWith(RUNNER, added), /cannot be bounded/, added);
  const decision = 'scripts/ci/swift-host-recovery.mjs';
  assert.throws(() => inputsWith(decision, 'await import(name);'), /cannot be followed/);
  assert.throws(() =>
    swiftHostInputs({ ...checkout, readFile: (path) => (path.endsWith('.yml') ? '' : 'x') }),
  );
  for (const path of [UNREAD, PROJECT, 'scripts/ci/ios-test-inventory.mjs'])
    assert.equal(isHostInput(path, null), true, path);
});

test('a tool change selects the host only for tools it reaches or files the tool change hid', () => {
  const reason = (...paths) =>
    hostReason(selectChecksForPaths(paths), false, () => true, selectChecksForPaths);
  const tool = 'scripts/ci/ios-test-inventory.mjs';
  assert.equal(selectChecksForPaths([tool]).reason, 'ci-tool-change');
  assert.equal(reason(tool), 'unchanged');
  assert.equal(reason(tool, UNREAD, 'docs/guide.md'), 'unchanged');
  assert.equal(reason('.github/actions/ios-native-toolchain/action.yml'), 'unchanged');
  assert.equal(reason(tool, 'scripts/ci/run-command.sh'), 'host-input');
  assert.equal(reason('.github/actions/ios-host-bootstrap/action.yml'), 'host-input');
  assert.equal(reason(tool, 'apps/mobile/ios/OrotMobile/AppDelegate.swift'), 'host-input');
  assert.equal(reason(tool, 'pnpm-lock.yaml'), 'shared-dependency-change');
  assert.equal(reason(tool, '.github/unknown.yml'), 'unknown-github-configuration');
  // Paths are classified in order, so only a file sorted after the tool is hidden by it.
  for (const [action, hidden] of [
    [tool, 'vendor/patches/example.patch'],
    ['.github/actions/ios-native-toolchain/action.yml', 'pnpm-lock.yaml'],
  ]) {
    assert.notEqual(selectChecksForPaths([action, hidden]).reason, 'shared-dependency-change');
    assert.equal(reason(action, hidden), 'shared-dependency-change');
  }
  // Without a second selection, or when it fails, a complete selection keeps running the host.
  const selection = selectChecksForPaths([tool, 'docs/guide.md']);
  assert.equal(
    hostReason(selection, false, () => true),
    'ci-tool-change',
  );
  const failing = () => {
    throw new Error('unavailable');
  };
  assert.equal(
    hostReason(selection, false, () => true, failing),
    'ci-tool-change',
  );
});
