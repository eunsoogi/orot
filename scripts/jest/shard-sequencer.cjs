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

const nameOf = ({ context, path: file }) =>
  path.relative(context.config.rootDir, file).split(path.sep).join('/');

/** Jest's sequencer, except that a listed file runs in its fixed shard and in no other, and before the rest. */
class ShardSequencer extends loadJestSequencer() {
  fixedShards = FIXED_SHARDS;

  shard(tests, options) {
    const { shardIndex, shardCount } = options;
    // An entry without a usable shard counts as not listed, so that its file still runs.
    const fixedShard = (test) => {
      const name = nameOf(test);
      const shard = Object.hasOwn(this.fixedShards, name) ? this.fixedShards[name] : undefined;
      return Number.isInteger(shard) && shard >= 1 && shard <= shardCount ? shard : undefined;
    };
    return [
      ...super.shard(tests, options).filter((test) => fixedShard(test) === undefined),
      ...tests.filter((test) => fixedShard(test) === shardIndex),
    ];
  }

  /**
   * The listed files need the most memory, and a worker holds more of it with every file it has run.
   * They only call a shared suite, so Jest's order by file size would put them together at the end (#5096).
   */
  sort(tests) {
    const isListed = (test) => Object.hasOwn(this.fixedShards, nameOf(test));
    const sorted = super.sort(tests);
    return [...sorted.filter(isListed), ...sorted.filter((test) => !isListed(test))];
  }
}

module.exports = ShardSequencer;
module.exports.FIXED_SHARDS = FIXED_SHARDS;
