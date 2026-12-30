const { createRequire } = require('node:module');
const path = require('node:path');

const FIXED_SHARDS = require('./fixed-mobile-shards.cjs');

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
