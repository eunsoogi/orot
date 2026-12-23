import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { listMobileTestFiles } from '../mobile-direct-reader-inventory.mjs';
import { assignShards, readDurations, suiteDurations } from '../mobile-shard-assignment.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const cli = join(root, 'scripts/ci/mobile-shard-assignment.mjs');
const Sequencer = createRequire(import.meta.url)('../../jest/mobile-shard-sequencer.cjs');
const SHARDS = [1, 2, 3];
const TESTS = Array.from({ length: 40 }, (_, index) => `apps/mobile/src/suite${index}.test.ts`);
const sizesOf = (tests) => Object.fromEntries(tests.map((name, index) => [name, 100 + index]));

function inDirectory(run) {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-shards-'));
  const write = (name, value) => {
    const path = join(directory, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
    return path;
  };
  try {
    return run({ directory, write });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Run the real Jest sequencer once per shard, as the three jobs do. */
function runShards(assignment, discovered, shardCount = 3) {
  return inDirectory(({ write }) => {
    const previous = process.env.OROT_MOBILE_SHARDS;
    process.env.OROT_MOBILE_SHARDS = write('shards.json', assignment);
    try {
      return SHARDS.map((shardIndex) => {
        const sequencer = new Sequencer();
        const tests = discovered.map((name) => ({ path: join(root, name) }));
        const own = sequencer.sort(sequencer.shard(tests, { shardIndex, shardCount }));
        return own.map(({ path }) => path.slice(root.length));
      });
    } finally {
      if (previous === undefined) delete process.env.OROT_MOBILE_SHARDS;
      else process.env.OROT_MOBILE_SHARDS = previous;
    }
  });
}

function partitionProblems(shards, expected) {
  const counts = new Map(expected.map((name) => [name, 0]));
  for (const name of shards.flat()) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].filter(([, count]) => count !== 1).map(([name]) => name);
}

test('every mobile test file in the repository runs in exactly one shard', () => {
  inDirectory(({ directory }) => {
    const output = join(directory, 'shards.json');
    const result = spawnSync(process.execPath, [cli, 'assign', join(directory, 'none'), output], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const tests = listMobileTestFiles(root);
    const shards = runShards(JSON.parse(readFileSync(output, 'utf8')), tests);
    assert.ok(shards.every((shard) => shard.length > 0));
    assert.deepEqual(partitionProblems(shards, tests), []);
    // The same check must report a test that one shard lost and one that two shards ran.
    const [lost] = shards[0];
    assert.deepEqual(partitionProblems([shards[0].slice(1), shards[1], shards[2]], tests), [lost]);
    assert.deepEqual(partitionProblems([shards[0], [...shards[1], lost], shards[2]], tests), [
      lost,
    ]);
  });
});

test('new, renamed and unrecorded files run once whatever the duration record contains', () => {
  const durations = Object.fromEntries(TESTS.slice(0, 30).map((name) => [name, 5000]));
  // Recorded under its old name only, or deleted since the record was made.
  durations['apps/mobile/src/oldName.test.ts'] = 90000;
  const tests = [...TESTS, 'apps/mobile/src/newName.test.ts'];
  const assignment = assignShards({ tests, sizes: sizesOf(tests), durations });
  assert.deepEqual(Object.keys(assignment.tests).sort(), [...tests].sort());
  // Jest may also discover a file that the assignment never listed.
  const discovered = [...tests, 'apps/mobile/src/unlisted.test.ts'];
  assert.deepEqual(partitionProblems(runShards(assignment, discovered), discovered), []);
});

test('the assignment is deterministic and balances recorded time', () => {
  const durations = Object.fromEntries(
    TESTS.map((name, index) => [name, index === 0 ? 60000 : 1000 + index * 300]),
  );
  const input = { sizes: sizesOf(TESTS), durations };
  const assignment = assignShards({ ...input, tests: TESTS });
  assert.deepEqual(assignShards({ ...input, tests: [...TESTS].reverse() }), assignment);
  const planned = Object.values(assignment.tests).reduce((sum, [, weight]) => sum + weight, 0);
  assert.equal(
    assignment.totals.reduce((sum, total) => sum + total),
    planned,
  );
  assert.ok(Math.max(...assignment.totals) - Math.min(...assignment.totals) < 2000);
  // Long suites start first inside a shard.
  for (const shard of runShards(assignment, TESTS)) {
    const weights = shard.map((name) => assignment.tests[name][1]);
    assert.deepEqual(
      weights,
      [...weights].sort((a, b) => b - a),
    );
  }
});

test('a missing or damaged duration record only costs balance', () => {
  inDirectory(({ write }) => {
    const valid = { schemaVersion: 1, durations: { [TESTS[0]]: 12 } };
    assert.deepEqual(readDurations(write('valid.json', valid)), valid.durations);
    for (const damaged of [
      '{"schemaVersion":1,"dura',
      { ...valid, schemaVersion: 2 },
      { schemaVersion: 1 },
      { schemaVersion: 1, durations: { [TESTS[0]]: 'long' } },
      { schemaVersion: 1, durations: { [TESTS[0]]: -1 } },
    ])
      assert.deepEqual(readDurations(write('damaged.json', damaged)), {});
  });
  const assignment = assignShards({ tests: TESTS, sizes: sizesOf(TESTS) });
  assert.deepEqual(partitionProblems(runShards(assignment, TESTS), TESTS), []);
});

test('a shard stops when the shared assignment is missing, damaged or for another shard count', () => {
  const valid = assignShards({ tests: TESTS, sizes: sizesOf(TESTS) });
  assert.throws(() => runShards('{"schemaVersion":1', TESTS));
  assert.throws(() => runShards({ ...valid, schemaVersion: 2 }, TESTS), /invalid/);
  assert.throws(() => runShards(valid, TESTS, 4), /invalid/);
  assert.throws(
    () => runShards({ ...valid, tests: { [TESTS[0]]: [4, 1] } }, TESTS),
    /unknown shard/,
  );
  const lane = spawnSync(
    'bash',
    [join(root, 'scripts/ci/run-test-suite.sh'), 'mobile-1', join(tmpdir(), 'mobile-shard-lane')],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        OROT_MOBILE_SHARDS: join(tmpdir(), 'no-such-assignment.json'),
      },
    },
  );
  assert.notEqual(lane.status, 0);
  assert.match(lane.stderr, /assignment/);
});

test('records keep paths and times only, and need all three shards', () => {
  const suite = (name, status, elapsed) => ({
    name: join(root, name),
    status,
    startTime: 10,
    endTime: 10 + elapsed,
    message: 'private output',
  });
  const record = suiteDurations({
    testResults: [suite(TESTS[0], 'passed', 40), suite(TESTS[1], 'failed', 15000)],
  });
  assert.deepEqual(record, { schemaVersion: 1, durations: { [TESTS[0]]: 40 } });
  inDirectory(({ directory, write }) => {
    const output = join(directory, 'merged.json');
    const merge = () =>
      spawnSync(process.execPath, [cli, 'merge', join(directory, 'lanes'), output]).status;
    for (const shard of [1, 2])
      write(`lanes/${shard}/durations.json`, {
        ...record,
        durations: { [TESTS[shard]]: shard },
      });
    assert.notEqual(merge(), 0);
    write('lanes/3/durations.json', { ...record, durations: { [TESTS[3]]: 3 } });
    assert.equal(merge(), 0);
    assert.deepEqual(readDurations(output), { [TESTS[1]]: 1, [TESTS[2]]: 2, [TESTS[3]]: 3 });
  });
});
