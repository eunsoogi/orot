import assert from 'node:assert/strict';
import test from 'node:test';
import { iosTestCohortTasks } from '../ios-test-cohorts.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';

const identifier =
  'OrotIntegrationTests/HermesDomainIntegrationTests/testNativePeriodStatementCachePreservesOwnerBoundaries';

// Registration proves selection only; the XCTest result must prove native behavior.
test('native cache owner fixture is scheduled once in core integration', () => {
  assert.equal(iosTestInventory('core').filter((value) => value === identifier).length, 1);
  const scheduled = iosTestCohortTasks('core-integration').flatMap((task) => task.identifiers);
  assert.equal(scheduled.filter((value) => value === identifier).length, 1);
});
