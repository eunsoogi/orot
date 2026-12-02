import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactLiveVoiceSpeechDiagnostic,
  duoAcceptanceDiagnosticTests,
  iosAcceptanceDiagnosticTests,
} from '../ios-acceptance-diagnostic-inventory.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';
import { resolveIosTestProfileSelection } from '../ios-test-profile-selection.mjs';

const journey =
  'OrotUITests/RootNavigationUITests/testLargeTextKeepsRootTabsAndRecordingActionsReachable';

// Destination admission does not establish native execution or successful geometry.
test('long-content observation retains fixtures and admits only explicit single Duo selection', () => {
  assert.ok(duoAcceptanceDiagnosticTests.includes(journey));
  assert.ok(iosTestInventory('fixtures').includes(journey));
  assert.ok(!iosTestInventory('duo').includes(journey));
  assert.deepEqual(resolveIosTestProfileSelection('duo', [journey]), {
    fixtureSelection: null,
    hostPreparation: false,
    isFixtureProfile: false,
  });
  assert.deepEqual(resolveIosTestProfileSelection('fixtures', [journey]), {
    fixtureSelection: 'fixtures',
    hostPreparation: false,
    isFixtureProfile: true,
  });
  assert.throws(
    () => resolveIosTestProfileSelection('duo', [journey, iosTestInventory('duo')[0]]),
    /explicit single journey/,
  );
  assert.throws(
    () => resolveIosTestProfileSelection('core', [journey]),
    /Duo or their existing fixture profile/,
  );
});

test('Recent Records outer drag selects only the explicit Duo journey', () => {
  const recent =
    'OrotUITests/SavedDocumentNavigationUITests/testRecentRecordsOuterStripScrollsWithoutStealingBack';
  assert.ok(duoAcceptanceDiagnosticTests.includes(recent));
  assert.ok(!iosTestInventory('duo').includes(recent));
  assert.deepEqual(resolveIosTestProfileSelection('duo', [recent]), {
    fixtureSelection: null,
    hostPreparation: false,
    isFixtureProfile: false,
  });
  assert.throws(
    () => resolveIosTestProfileSelection('duo', [recent, iosTestInventory('duo')[0]]),
    /explicit single journey/,
  );
  assert.throws(
    () => resolveIosTestProfileSelection('core', [recent]),
    /Duo or their existing fixture profile/,
  );
});

test('Live VoiceOver comparison requires one explicitly selected diagnostic on its own profile', () => {
  const expanded =
    'OrotUITests/LiveVoiceStatusSpeechUITests/testVoiceOverReadsExpandedLiveStatusAndControlsInOrder';
  const compact = compactLiveVoiceSpeechDiagnostic;
  assert.ok(iosAcceptanceDiagnosticTests.includes(compact));
  assert.ok(duoAcceptanceDiagnosticTests.includes(expanded));
  assert.ok(!iosTestInventory('core').includes(compact));
  assert.ok(!iosTestInventory('duo').includes(expanded));
  assert.doesNotThrow(() => resolveIosTestProfileSelection('core', [compact]));
  assert.doesNotThrow(() => resolveIosTestProfileSelection('duo', [expanded]));
  for (const profile of ['duo', 'speech', 'fixtures']) {
    assert.throws(
      () => resolveIosTestProfileSelection(profile, [compact]),
      /explicit single Core diagnostic/,
    );
  }
  assert.throws(
    () => resolveIosTestProfileSelection('core', [compact, iosTestInventory('core')[0]]),
    /explicit single Core diagnostic/,
  );
  assert.throws(
    () => resolveIosTestProfileSelection('core', [expanded]),
    /Duo acceptance diagnostics require Duo/,
  );
  assert.throws(
    () => resolveIosTestProfileSelection('duo', [expanded, iosTestInventory('duo')[0]]),
    /explicit single journey/,
  );
});
