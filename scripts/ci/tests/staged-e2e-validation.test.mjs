import assert from 'node:assert/strict';
import test from 'node:test';
import { selectChecksForPaths } from '../changed-paths-select.mjs';
import { resolveFullValidationDeferred } from '../select-changed-paths.mjs';

test('only an explicitly drafted pull request defers full E2E validation', () => {
  assert.equal(
    resolveFullValidationDeferred('pull_request', { pull_request: { draft: true } }),
    true,
  );
  for (const [event, payload] of [
    ['pull_request', { pull_request: { draft: false } }],
    ['pull_request', { pull_request: {} }],
    ['push', { pull_request: { draft: true } }],
    ['workflow_dispatch', { pull_request: { draft: true } }],
    ['pull_request', null],
  ]) {
    assert.equal(resolveFullValidationDeferred(event, payload), false, `${event} ${payload}`);
  }
});

test('draft mode does not weaken conservative changed-path selection', () => {
  const docs = selectChecksForPaths(['docs/development.md']);
  assert.equal(docs.policy_tests, true);
  assert.equal(docs.ios_build, false);
  assert.equal(docs.ios_tests, false);

  const integration = selectChecksForPaths(['apps/mobile/ios/OrotMobile/AppDelegate.swift']);
  assert.equal(integration.ios_tests, true);
});
