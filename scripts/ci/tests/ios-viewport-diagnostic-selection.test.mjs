import assert from 'node:assert/strict';
import test from 'node:test';
import { duoAcceptanceDiagnosticTests } from '../ios-acceptance-diagnostic-inventory.mjs';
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

test('expanded Live large-text transcript stays an explicit single Duo diagnostic', () => {
  const selector =
    'OrotUITests/LiveVoiceExpandedTranscriptUITests/testExpandedLiveStackWithLargeTextAndLongTranscript';
  assert.ok(duoAcceptanceDiagnosticTests.includes(selector));
  assert.ok(!iosTestInventory('duo').includes(selector));
  assert.deepEqual(resolveIosTestProfileSelection('duo', [selector]), {
    fixtureSelection: null,
    hostPreparation: false,
    isFixtureProfile: false,
  });
  assert.throws(
    () => resolveIosTestProfileSelection('core', [selector]),
    /Duo or their existing fixture profile/,
  );
});
