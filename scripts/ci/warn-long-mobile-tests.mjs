import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const { FIXED_SHARDS } = createRequire(import.meta.url)('../jest/shard-sequencer.cjs');
const MOBILE_ROOT = fileURLToPath(new URL('../../apps/mobile/', import.meta.url));
export const LONG_TEST_SECONDS = 200;

/** Name each test file of a raw Jest result that took too long to stay out of the list of fixed shards. */
export function longUnlistedTests(results, listed = FIXED_SHARDS, mobileRoot = MOBILE_ROOT) {
  return (results?.testResults ?? [])
    .map(({ name, startTime, endTime }) => ({
      name: relative(mobileRoot, name).split(sep).join('/'),
      seconds: Math.round((endTime - startTime) / 1000),
    }))
    .filter(({ name, seconds }) => seconds > LONG_TEST_SECONDS && !Object.hasOwn(listed, name));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // This only informs, so a result that cannot be read must not fail the shard.
  try {
    const results = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    for (const { name, seconds } of longUnlistedTests(results))
      console.log(
        `::warning title=Long mobile test file::${name} took ${seconds} s and has no fixed shard. Consider adding it to scripts/jest/fixed-mobile-shards.cjs.`,
      );
  } catch (error) {
    console.log(`Long test files were not checked: ${error.message}`);
  }
}
