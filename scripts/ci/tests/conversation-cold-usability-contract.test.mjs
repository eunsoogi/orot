import assert from 'node:assert/strict';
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
