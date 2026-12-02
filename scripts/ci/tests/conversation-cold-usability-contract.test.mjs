import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { iosTestInventory } from '../ios-test-inventory.mjs';
import { resolveIosTestProfileSelection } from '../ios-test-profile-selection.mjs';
import { environmentForRunner } from '../ios-test-reminder-diagnostic.mjs';

const selector =
  'OrotUITests/ConversationContinuousEntryUITests/testContinuousEntryRestoresChoiceBoundaryAfterRestart';
const flag = 'TEST_RUNNER_OROT_TEST_COLD_RESTORE_USABILITY';

test('cold usability reuses the official single fixture and forwards its opt-in', () => {
  assert.ok(iosTestInventory('fixtures').includes(selector));
  assert.deepEqual(resolveIosTestProfileSelection('fixtures', [selector]), {
    fixtureSelection: 'fixtures',
    hostPreparation: false,
    isFixtureProfile: true,
  });
  assert.equal(
    environmentForRunner('fixtures', [selector], 'timing', { [flag]: 'YES' })[flag],
    'YES',
  );
});

test('cold usability cannot replace the normal journey in a broader fixture run', () => {
  const routine = iosTestInventory('fixtures');
  const optIn = { [flag]: 'YES' };
  assert.equal(environmentForRunner('fixtures', routine, 'normal', {})[flag], undefined);
  assert.throws(
    () => environmentForRunner('fixtures', routine, 'timing', optIn),
    /cold restore usability requires its exact single fixtures selector/i,
  );
  assert.throws(
    () => environmentForRunner('core', [selector], 'timing', optIn),
    /cold restore usability requires its exact single fixtures selector/i,
  );
});

test('the opt-in ends after observing the same restored page without a follow-up send', () => {
  const suite = readFileSync(
    'apps/mobile/ios/OrotUITests/ConversationContinuousEntryUITests.swift',
    'utf8',
  );
  assert.match(suite, /let observeTimestamps = !measureColdUsability &&/u);
  assert.match(
    suite,
    /app\.terminate\(\)[\s\S]*launchRestoredAnswer\(app, measureColdUsability: measureColdUsability, testCase: self\)\s+guard !measureColdUsability else \{ return \}/u,
  );
});
