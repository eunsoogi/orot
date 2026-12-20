import assert from 'node:assert/strict';
import test from 'node:test';
import { selectChecksForEvent } from '../select-changed-paths.mjs';
import { hostReason } from '../swift-host-selection.mjs';

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const pr = {
  action: 'synchronize',
  pull_request: { base: { sha: base, ref: 'stack-parent' }, head: { sha: head } },
};
const docs = 'M\0docs/guide.md\0';
const source = 'apps/mobile/ios/OrotMobile/MedicationDoseCursor.swift';
const select = (diff) => selectChecksForEvent('pull_request', pr, () => diff);

test('stacked updates use the complete PR diff and main uses both push endpoints', () => {
  for (const [event, payload, range] of [
    ['pull_request', pr, [base + '...' + head]],
    ['push', { before: base, after: head }, [base, head]],
  ]) {
    let actual;
    const selection = selectChecksForEvent(event, payload, (args) => {
      actual = args;
      return docs;
    });
    assert.deepEqual(actual, range);
    assert.equal(hostReason(selection), 'unchanged');
    assert.equal(
      hostReason(selectChecksForEvent(event, payload, () => docs + 'M\0' + source + '\0')),
      'host-input',
    );
  }
});

test('native inputs, helpers, fixtures and tooling select the Mac before allocation', () => {
  for (const path of [
    source,
    'scripts/tests/MedicationDoseCursorTests.swift',
    'scripts/tests/MealPhotoStampFixtures.swift',
    'scripts/tests/native-return-hosts.mjs',
    'scripts/tests/native-swift-regressions-host.sh',
    'scripts/ci/run-command.sh',
    '.github/actions/ios-host-bootstrap/action.yml',
    '.github/workflows/unit-test.yml',
    'Package.swift',
    '.xcode-version',
    'apps/mobile/ios/Navigation/NavigationActionDescriptor.swift',
  ]) {
    for (const diff of [
      'A\0' + path + '\0',
      'D\0' + path + '\0',
      'R100\0' + path + '\0docs/a.md\0',
      'R100\0docs/a.md\0' + path + '\0',
    ]) {
      assert.notEqual(hostReason(select(diff)), 'unchanged', diff);
    }
  }
});

test('manual, release, missing inventory and incomplete comparisons never skip', () => {
  for (const event of ['workflow_dispatch', 'release', 'schedule']) {
    assert.notEqual(hostReason(selectChecksForEvent(event, {}, () => docs)), 'unchanged');
  }
  for (const diff of ['', docs + 'R100\0docs/old.md\0', 'M\0docs/a.md', 'X\0docs/a.md\0']) {
    assert.notEqual(hostReason(select(diff)), 'unchanged');
  }
  assert.equal(hostReason(select(docs), true), 'forced');
  assert.equal(
    hostReason(select(docs), false, () => false),
    'inventory-unavailable',
  );
  assert.equal(
    hostReason(select(docs), false, () => {
      throw new Error('missing source');
    }),
    'inventory-unavailable',
  );
});
