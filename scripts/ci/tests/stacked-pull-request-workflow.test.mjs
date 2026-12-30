import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveChangedPaths, resolveFullValidationDeferred } from '../select-changed-paths.mjs';

test('stacked comparisons use the event base and exact head, and only drafts defer the full gate', () => {
  const pullRequest = {
    base: { ref: 'eunsoogi/parent-lane', sha: 'a'.repeat(40) },
    head: { sha: 'b'.repeat(40) },
    draft: true,
  };
  let received;
  const result = resolveChangedPaths('pull_request', { pull_request: pullRequest }, (args) => {
    received = args;
    return 'M\0apps/mobile/ios/OrotMobile/RecordingExportFiles.swift\0';
  });
  assert.deepEqual(received, ['a'.repeat(40) + '...' + 'b'.repeat(40)]);
  assert.equal(result.complete, true);
  assert.equal(resolveFullValidationDeferred('pull_request', { pull_request: pullRequest }), true);
  assert.equal(
    resolveFullValidationDeferred('pull_request', {
      pull_request: { ...pullRequest, draft: false },
    }),
    false,
  );
  assert.equal(resolveFullValidationDeferred('pull_request', { pull_request: {} }), false);
});
