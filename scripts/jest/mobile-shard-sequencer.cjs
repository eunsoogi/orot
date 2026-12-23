'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '../..');
// Under pnpm's strict layout the default sequencer belongs to Jest's own dependencies.
const jestDir = path.dirname(
  require.resolve('jest/package.json', { paths: [path.join(repoRoot, 'apps/mobile')] }),
);
const jestCoreDir = path.dirname(require.resolve('@jest/core/package.json', { paths: [jestDir] }));
const jestConfigDir = path.dirname(
  require.resolve('jest-config/package.json', { paths: [jestCoreDir] }),
);
const sequencerModule = require(
  require.resolve('@jest/test-sequencer', { paths: [jestCoreDir, jestConfigDir] }),
);
const DefaultSequencer = sequencerModule.default ?? sequencerModule;

/**
 * Read the shared partition, relative to the repository because Jest runs inside apps/mobile. Stop
 * instead of guessing: shards that disagree would lose tests.
 */
function readAssignment(file, shardCount) {
  const assignment = JSON.parse(fs.readFileSync(path.resolve(repoRoot, file), 'utf8'));
  if (assignment.schemaVersion !== 1 || assignment.shardCount !== shardCount || !assignment.tests)
    throw new Error('The mobile shard assignment is invalid');
  for (const entry of Object.values(assignment.tests))
    if (!Number.isInteger(entry?.[0]) || entry[0] < 1 || entry[0] > shardCount)
      throw new Error('The mobile shard assignment names an unknown shard');
  return assignment.tests;
}

const nameOf = (test) => path.relative(repoRoot, test.path).split(path.sep).join('/');

/** A suite that only Jest discovers has no entry; its name alone then picks the same one shard. */
function shardOf(name, tests, shardCount) {
  if (Object.hasOwn(tests, name)) return tests[name][0];
  return (crypto.createHash('sha1').update(name).digest().readUInt32BE(0) % shardCount) + 1;
}

/** Splits Jest's own discovery by the assignment that all shards of one run share. */
class MobileShardSequencer extends DefaultSequencer {
  shard(tests, { shardIndex, shardCount }) {
    this.assignment = readAssignment(process.env.OROT_MOBILE_SHARDS, shardCount);
    return tests.filter(
      (test) => shardOf(nameOf(test), this.assignment, shardCount) === shardIndex,
    );
  }

  /** Start long suites first so that none is left to run alone at the end. */
  sort(tests) {
    if (!this.assignment) return super.sort(tests);
    const weight = (test) => this.assignment[nameOf(test)]?.[1] ?? Infinity;
    return [...tests].sort((a, b) => weight(b) - weight(a) || (a.path < b.path ? -1 : 1));
  }
}

module.exports = MobileShardSequencer;
