import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../require-unit-lanes.sh', import.meta.url));
const otherShards = ['MOBILE_SHARD_2', 'MOBILE_SHARD_3', 'MOBILE_SHARD_4', 'MOBILE_SHARD_5'];
const laneKeys = ['MOBILE_SHARD_1', ...otherShards, 'UNIT_PACKAGES'];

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

test('a selected mobile run requires every planned lane and skips only explicitly empty lanes', () => {
  const selected = {
    MOBILE_MODE: 'selected',
    MOBILE_LANES: 'mobile-1',
    ...Object.fromEntries(otherShards.map((lane) => [lane, 'skipped'])),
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
    for (const lane of otherShards)
      assert.notEqual(
        check('true', { ...selected, [lane]: result }).status,
        0,
        `${lane} ${result}`,
      );
  for (const id of [1, 2, 3, 4, 5]) {
    const lanes = Array.from({ length: id }, (_, i) => `mobile-${i + 1}`).join(' ');
    const outcomes = Object.fromEntries(
      [1, 2, 3, 4, 5].map((lane) => [`MOBILE_SHARD_${lane}`, lane <= id ? 'success' : 'skipped']),
    );
    assert.equal(
      check('true', { MOBILE_MODE: 'selected', MOBILE_LANES: lanes, ...outcomes }).status,
      0,
    );
  }
  for (const roster of ['', 'mobile-1 mobile-1', 'mobile-6', 'mobile-10'])
    assert.notEqual(check('true', { ...selected, MOBILE_LANES: roster }).status, 0);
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
