import assert from 'node:assert/strict';
import test from 'node:test';
import { materialSwipeReversalTest } from '../ios-acceptance-diagnostic-inventory.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';
import { resolveIosTestProfileSelection } from '../ios-test-profile-selection.mjs';
import { explicitIosDiagnosticSelectors } from './ios-test-explicit-diagnostics.mjs';

test('material reversal requires its standalone Core selector and explicit operator input', () => {
  assert.equal(
    explicitIosDiagnosticSelectors().filter((id) => id === materialSwipeReversalTest).length,
    1,
  );
  for (const profile of ['core', 'fixtures', 'duo'])
    assert.ok(!iosTestInventory(profile).includes(materialSwipeReversalTest));
  const select = (profile, tests, input) =>
    resolveIosTestProfileSelection(
      profile,
      tests,
      undefined,
      undefined,
      undefined,
      undefined,
      input,
    );
  assert.deepEqual(select('core', [materialSwipeReversalTest], 'YES'), {
    fixtureSelection: null,
    hostPreparation: false,
    isFixtureProfile: false,
  });
  for (const [profile, tests, input] of [
    ['core', [materialSwipeReversalTest], undefined],
    ['core', [materialSwipeReversalTest], 'NO'],
    ['duo', [materialSwipeReversalTest], 'YES'],
    ['fixtures', [materialSwipeReversalTest], 'YES'],
    ['core', [materialSwipeReversalTest, iosTestInventory('core')[0]], 'YES'],
    ['core', [iosTestInventory('core')[0]], 'YES'],
  ])
    assert.throws(() => select(profile, tests, input), /standalone|explicit single Core/);
});
