import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import {
  compactLiveVoiceSpeechDiagnostic,
  duoAcceptanceDiagnosticTests,
  iosAcceptanceDiagnosticTests,
  overviewFirstDisplayTest,
} from '../ios-acceptance-diagnostic-inventory.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';
import { resolveIosTestProfileSelection } from '../ios-test-profile-selection.mjs';
import { fixture } from './fixtures/ios-test-runner.mjs';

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

test('source-return drag and status-bar diagnostics select their distinct native destinations', () => {
  const drag =
    'OrotUITests/EvidenceSourceDuoUITests/testOlderCitationFollowsTheReaderAcrossSourceReturns';
  const statusBar =
    'OrotUITests/EvidenceSourceDuoUITests/testStatusBarScrollToTopKeepsTheOlderCitationAcrossSourceReturns';
  assert.ok(duoAcceptanceDiagnosticTests.includes(drag));
  assert.ok(iosAcceptanceDiagnosticTests.includes(statusBar));
  for (const [profile, selector] of [
    ['duo', drag],
    ['core', statusBar],
  ]) {
    assert.ok(!iosTestInventory(profile).includes(selector));
    const selected = fixture(0, profile, 'all', [selector]);
    try {
      assert.equal(selected.outcome.status, 0, selected.outcome.stderr);
      const execution = selected.calls.find((call) => call.name === 'xcodebuild');
      assert.deepEqual(
        execution.args.filter((arg) => arg.startsWith('-only-testing:')),
        ['-only-testing:' + selector],
      );
    } finally {
      rmSync(selected.directory, { recursive: true, force: true });
    }
  }
  assert.throws(() => resolveIosTestProfileSelection('duo', [statusBar]), /dedicated/);
  assert.throws(() => resolveIosTestProfileSelection('core', [drag]), /requires Duo|require Duo/);
});

test('Recent Records outer drag selects only the explicit Duo journey', () => {
  const recent =
    'OrotUITests/SavedDocumentNavigationUITests/testDocumentCatalogOuterStripScrollsWithoutStealingBack';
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

test('the first display film runs alone on an iPhone or a Duo and stays out of the default lists', () => {
  for (const profile of ['core', 'duo']) {
    assert.ok(!iosTestInventory(profile).includes(overviewFirstDisplayTest));
    assert.doesNotThrow(() => resolveIosTestProfileSelection(profile, [overviewFirstDisplayTest]));
    assert.throws(() =>
      resolveIosTestProfileSelection(profile, [
        overviewFirstDisplayTest,
        iosTestInventory(profile)[0],
      ]),
    );
  }
});

test('Health Records rail and moving-indicator evidence requires explicit Duo selection', () => {
  const selector =
    'OrotUITests/HealthScrollIndicatorUITests/testHealthLibraryMovingIndicatorAndOverlappingRailBack';
  assert.ok(duoAcceptanceDiagnosticTests.includes(selector));
  assert.ok(!iosTestInventory('duo').includes(selector));
  assert.throws(
    () => resolveIosTestProfileSelection('core', [selector]),
    /requires Duo|require Duo/,
  );
  const selected = fixture(0, 'duo', 'all', [selector]);
  try {
    assert.equal(selected.outcome.status, 0, selected.outcome.stderr);
    assert.deepEqual(
      selected.calls
        .find((call) => call.name === 'xcodebuild')
        .args.filter((arg) => arg.startsWith('-only-testing:')),
      ['-only-testing:' + selector],
    );
  } finally {
    rmSync(selected.directory, { recursive: true, force: true });
  }
});
