import assert from 'node:assert/strict';
import test from 'node:test';
import { selectChecksForPaths } from '../changed-paths-select.mjs';

test('vendor and each native host harness surface select required unit execution', () => {
  for (const path of [
    'vendor/patches/@op-engineering__op-sqlite@18.2.5.patch',
    'scripts/native-cache/cacheSafety.test.cpp',
    'scripts/native-cache/cacheAllocation.test.cpp',
    'scripts/native-cache/cacheFailure.test.cpp',
    'scripts/native-cache/cacheDriver.test.cpp',
    'scripts/native-cache/workerTransaction.test.cpp',
    'scripts/native-cache/physicalClose.test.cpp',
    'scripts/native-cache/statementInterrupt.test.cpp',
    'scripts/native-cache/derivedKeyMemo.test.c',
    'scripts/native-cache/run-tests.sh',
  ]) {
    const selected = selectChecksForPaths([path]);
    assert.equal(selected.unit_tests, true, path);
    assert.equal(selected.policy_tests, true, path);
  }
});

test('Unit Test reusable lane selects the same required checks as its caller', () => {
  const lane = selectChecksForPaths(['.github/workflows/unit-test-lane.yml']);
  const caller = selectChecksForPaths(['.github/workflows/unit-test.yml']);
  assert.equal(lane.typecheck, true);
  assert.equal(lane.unit_tests, true);
  assert.equal(lane.policy_tests, true);
  assert.equal(lane.yaml, true);
  assert.equal(lane.ios_build, false);
  assert.equal(lane.ios_tests, false);
  assert.deepEqual(lane, { ...caller, paths: lane.paths });
});
