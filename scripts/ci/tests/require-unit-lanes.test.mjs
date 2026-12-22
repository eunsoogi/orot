import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../require-unit-lanes.sh', import.meta.url));
const laneKeys = ['MOBILE_SHARD_1', 'MOBILE_SHARD_2', 'MOBILE_SHARD_3', 'UNIT_PACKAGES'];

function check(selected, overrides = {}) {
  const outcomes = Object.fromEntries(
    laneKeys.map((lane) => [lane, selected === 'true' ? 'success' : 'skipped']),
  );
  return spawnSync('bash', [gate], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      SELECTION_RESULT: 'success',
      SELECTION_COMPLETE: 'true',
      UNIT_SELECTED: selected,
      MOBILE_MODE: selected === 'true' ? 'full' : '',
      ...outcomes,
      ...overrides,
    },
  });
}

test('requires every selected lane; accepts an explicit verified no-op', () => {
  assert.equal(check('true').status, 0);
  assert.equal(check('false').status, 0);
  assert.notEqual(check('false', { UNIT_PACKAGES: 'success' }).status, 0);
});

test('a selected mobile run needs its one job and proves the other shards were never started', () => {
  const selected = {
    MOBILE_MODE: 'selected',
    MOBILE_SHARD_2: 'skipped',
    MOBILE_SHARD_3: 'skipped',
  };
  assert.equal(check('true', selected).status, 0);
  for (const result of ['failure', 'skipped', 'cancelled', ''])
    for (const lane of ['MOBILE_SHARD_1', 'UNIT_PACKAGES'])
      assert.notEqual(
        check('true', { ...selected, [lane]: result }).status,
        0,
        `${lane} ${result}`,
      );
  for (const result of ['failure', 'cancelled', 'success', ''])
    assert.notEqual(check('true', { ...selected, MOBILE_SHARD_2: result }).status, 0, result);
  // Skipped shards without a selected plan are lost shards.
  assert.notEqual(check('true', { ...selected, MOBILE_MODE: 'full' }).status, 0);
  for (const mode of ['', 'partial'])
    assert.notEqual(check('true', { MOBILE_MODE: mode }).status, 0, mode);
});

test('rejects failed selection, missing selection signals, and incomplete lane evidence', () => {
  for (const overrides of [
    { SELECTION_RESULT: 'failure' },
    { SELECTION_RESULT: 'cancelled' },
    { SELECTION_COMPLETE: '' },
    { UNIT_SELECTED: '' },
  ]) {
    assert.notEqual(check('true', overrides).status, 0);
  }
  for (const lane of laneKeys) {
    for (const result of ['failure', 'skipped', 'cancelled', '']) {
      assert.notEqual(check('true', { [lane]: result }).status, 0, `${lane}: ${result}`);
    }
  }
});
