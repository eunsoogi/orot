import assert from 'node:assert/strict';
import test from 'node:test';
import { selectChecksForPaths } from '../changed-paths-select.mjs';
import { MAC_CHECK_EXCLUSIONS } from '../mac-check-exclusions.mjs';
import { hostReason, isHostInput } from '../swift-host-selection.mjs';

const UI_TEST = 'apps/mobile/ios/OrotUITests/ManualHistoryUITests.swift';
const TOOL = 'scripts/ci/ios-test-inventory.mjs';
const EXCLUDED = MAC_CHECK_EXCLUSIONS.map((entry) =>
  entry.endsWith('/') ? entry + 'example.test.mjs' : entry,
);
const reason = (...paths) =>
  hostReason(selectChecksForPaths(paths), false, () => true, selectChecksForPaths);

test('the host skips the excluded tools and keeps every native and tool file', () => {
  assert.equal(reason(...EXCLUDED), 'unchanged');
  assert.equal(reason(...EXCLUDED, 'docs/guide.md'), 'unchanged');
  for (const path of [
    UI_TEST,
    TOOL,
    'apps/mobile/ios/OrotIntegrationTests/NavigationFadeIntegrationTests.m',
    'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj',
    'scripts/ci/run-command.sh',
    'scripts/ci/new-helper',
    'scripts/tests/native-swift-regressions-host.sh',
    '.github/actions/ios-native-toolchain/action.yml',
    '.github/workflows/unit-test.yml',
    // Swift and toolchain files count by name wherever they are.
    'scripts/ci/tests/fixtures/ios-fixture-runloop.swift',
    'scripts/ci/tests/.nvmrc',
  ]) {
    assert.equal(isHostInput(path), true, path);
    assert.notEqual(reason(...EXCLUDED, path), 'unchanged', path);
  }
});

test('an excluded tool does not hide the reason of another path', () => {
  // Paths are classified in order, so a file sorted after the excluded tool is hidden by it.
  const hidden = 'vendor/patches/example.patch';
  for (const excluded of EXCLUDED) {
    assert.equal(selectChecksForPaths([excluded, hidden]).reason, 'ci-tool-change');
    assert.equal(reason(excluded, hidden), 'shared-dependency-change');
    assert.equal(reason(excluded, 'zz-unknown'), selectChecksForPaths(['zz-unknown']).reason);
    assert.equal(reason(excluded, TOOL), 'ci-tool-change');
  }
  assert.equal(reason(EXCLUDED[0], 'pnpm-lock.yaml'), 'shared-dependency-change');
  assert.equal(reason(EXCLUDED[0], '.github/unknown.yml'), 'unknown-github-configuration');
});

test('a complete selection keeps the host when it cannot be selected again', () => {
  const selection = selectChecksForPaths([EXCLUDED[0], 'docs/guide.md']);
  const complete = () => true;
  assert.equal(hostReason(selection, false, complete), 'ci-tool-change');
  const failing = () => {
    throw new Error('unavailable');
  };
  assert.equal(hostReason(selection, false, complete, failing), 'ci-tool-change');
  const unavailable = { all: true, paths: [], reason: 'comparison-unavailable' };
  assert.equal(
    hostReason(unavailable, false, complete, selectChecksForPaths),
    'comparison-unavailable',
  );
  assert.equal(hostReason(selection, true, complete, selectChecksForPaths), 'forced');
});
