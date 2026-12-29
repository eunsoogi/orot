const { createRequire } = require('node:module');
const path = require('node:path');

/**
 * The longest mobile test files, each with the shard that runs it (#4788). Every other file runs in the
 * shard that Jest gives it. This list names files and shards only; recorded times stay out of the repository.
 * docs/development.md tells how to renew it.
 */
const FIXED_SHARDS = {
  'src/storage/__tests__/continuedFromAnotherMemoryWithSnapshot.sqlite.test.ts': 1,
  'src/storage/__tests__/continuedWithoutSourceWithoutSnapshot.sqlite.test.ts': 1,
  'src/storage/__tests__/lateRecoveryWrite.sqlite.test.ts': 1,
  'src/storage/__tests__/lateWriteWithoutSource.sqlite.test.ts': 1,
  'src/storage/__tests__/pausedWithoutSourceWithoutSnapshot.sqlite.test.ts': 1,
  'src/aiFeatures/integration/__tests__/savedAnswerSourceChanges.sqlite.test.ts': 2,
  'src/storage/__tests__/deletionDuringPause.sqlite.test.ts': 2,
  'src/storage/__tests__/endDuringPause.sqlite.test.ts': 2,
  'src/storage/__tests__/stateDuringPauseWithSnapshot.sqlite.test.ts': 2,
  'src/storage/__tests__/continuedFromDeletedMemoryWithoutSnapshot.sqlite.test.ts': 3,
  'src/storage/__tests__/lateRecoveryWriteWithoutSource.sqlite.test.ts': 3,
  'src/storage/__tests__/pausedMemoryText.sqlite.test.ts': 3,
  'src/storage/__tests__/runningMemoryText.sqlite.test.ts': 3,
  'src/storage/__tests__/continuedWithoutSourceWithSnapshot.sqlite.test.ts': 4,
  'src/storage/__tests__/deletionDuringAnswer.sqlite.test.ts': 4,
  'src/storage/__tests__/endDuringPauseWithSnapshot.sqlite.test.ts': 4,
  'src/storage/__tests__/continuedFromAnotherMemoryWithoutSnapshot.sqlite.test.ts': 5,
  'src/storage/__tests__/continuedFromDeletedMemoryWithSnapshot.sqlite.test.ts': 5,
  'src/storage/__tests__/lateInstructionWrite.sqlite.test.ts': 5,
  'src/storage/__tests__/pausedWithoutSourceWithSnapshot.sqlite.test.ts': 5,
};

/** Load the sequencer that Jest itself uses for --shard; pnpm keeps it below Jest's own packages. */
function loadJestSequencer() {
  let load = createRequire(path.resolve(__dirname, '../../apps/mobile/package.json'));
  for (const name of ['jest', '@jest/core', 'jest-config'])
    load = createRequire(load.resolve(`${name}/package.json`));
  return load('@jest/test-sequencer').default;
}

/** Jest's sequencer, except that a listed file runs in its fixed shard and in no other. */
class ShardSequencer extends loadJestSequencer() {
  fixedShards = FIXED_SHARDS;

  shard(tests, options) {
    const { shardIndex, shardCount } = options;
    // An entry without a usable shard counts as not listed, so that its file still runs.
    const fixedShard = ({ context, path: file }) => {
      const name = path.relative(context.config.rootDir, file).split(path.sep).join('/');
      const shard = Object.hasOwn(this.fixedShards, name) ? this.fixedShards[name] : undefined;
      return Number.isInteger(shard) && shard >= 1 && shard <= shardCount ? shard : undefined;
    };
    return [
      ...super.shard(tests, options).filter((test) => fixedShard(test) === undefined),
      ...tests.filter((test) => fixedShard(test) === shardIndex),
    ];
  }
}

module.exports = ShardSequencer;
module.exports.FIXED_SHARDS = FIXED_SHARDS;
