import assert from 'node:assert/strict';
import test from 'node:test';
import { selectChecksForEvent } from '../select-changed-paths.mjs';

const app = 'apps/mobile/ios/OrotMobile/';

test('Swift-only backup zone contract changes run policy tests', () => {
  const event = {
    pull_request: { base: { sha: 'a'.repeat(40) }, head: { sha: 'b'.repeat(40) } },
  };
  for (const [file, policyTests] of [
    ['ICloudBackupRestorer.swift', true],
    ['ICloudBackupRunner.swift', true],
    ['ICloudBackupStore.swift', true],
    // Every production Swift source selects the policy tests.
    ['AppDelegate.swift', true],
    ['LaunchScreen.storyboard', false],
  ]) {
    const path = app + file;
    const selection = selectChecksForEvent('pull_request', event, () => `M\0${path}\0`);

    assert.equal(selection.reason, 'matched-paths', path);
    assert.equal(selection.policy_tests, policyTests, path);
    assert.equal(selection.ios_build, true, path);
    assert.equal(selection.ios_tests, true, path);
  }
});
