import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listMobileTestFiles } from './mobile-direct-reader-inventory.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const SHARD_COUNT = 3;
export const ASSIGNMENT_VERSION = 1;
const DURATIONS_VERSION = 1;

const isDuration = (value) => Number.isFinite(value) && value > 0;

/**
 * Give every test one shard: longest first, each to the shard with the least planned time. A test
 * without a recorded duration is estimated from its size, so new and renamed files still count.
 * Records only change the balance; they can never add, drop or repeat a test.
 */
export function assignShards({ tests, sizes, durations = {} }) {
  let knownTime = 0;
  let knownSize = 0;
  for (const test of tests)
    if (isDuration(durations[test])) {
      knownTime += durations[test];
      knownSize += sizes[test];
    }
  const timePerByte = knownSize > 0 ? knownTime / knownSize : 1;
  const planned = tests
    .map((test) => ({
      test,
      weight: Math.round(isDuration(durations[test]) ? durations[test] : sizes[test] * timePerByte),
    }))
    .sort((a, b) => b.weight - a.weight || (a.test < b.test ? -1 : 1));
  const totals = Array(SHARD_COUNT).fill(0);
  const assigned = {};
  for (const { test, weight } of planned) {
    const shard = totals.indexOf(Math.min(...totals));
    totals[shard] += weight;
    assigned[test] = [shard + 1, weight];
  }
  return { schemaVersion: ASSIGNMENT_VERSION, shardCount: SHARD_COUNT, totals, tests: assigned };
}

/** Accept only a complete duration record; anything else means that no duration is known. */
export function readDurations(path) {
  try {
    const record = JSON.parse(readFileSync(path, 'utf8'));
    const { durations } = record;
    if (record.schemaVersion !== DURATIONS_VERSION || !durations || Array.isArray(durations))
      return {};
    return Object.values(durations).every(isDuration) ? durations : {};
  } catch {
    return {};
  }
}

/** Keep only paths and elapsed milliseconds of passing suites from Jest's raw output. */
export function suiteDurations(results, root = ROOT) {
  const durations = {};
  for (const { name, status, startTime, endTime } of results?.testResults ?? []) {
    const elapsed = endTime - startTime;
    if (status === 'passed' && isDuration(elapsed))
      durations[relative(root, name).split(sep).join('/')] = elapsed;
  }
  return { schemaVersion: DURATIONS_VERSION, durations };
}

function writeJson(path, value) {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value)}\n`);
}

const commands = {
  /** Decide the partition once, before the shards start, so that all of them read the same one. */
  assign([durationsPath, output]) {
    const tests = listMobileTestFiles(ROOT);
    const sizes = Object.fromEntries(tests.map((test) => [test, statSync(join(ROOT, test)).size]));
    const durations = readDurations(durationsPath);
    const assignment = assignShards({ tests, sizes, durations });
    writeJson(output, assignment);
    const recorded = tests.filter((test) => durations[test]).length;
    process.stdout.write(
      `Mobile shards: tests=${tests.length} recorded=${recorded} planned=${assignment.totals.join('/')}\n`,
    );
  },
  record([rawResults, output]) {
    writeJson(output, suiteDurations(JSON.parse(readFileSync(rawResults, 'utf8'))));
  },
  /** Join the records of one complete run. */
  merge([lanes, output]) {
    const records = readdirSync(lanes, { recursive: true })
      .filter((path) => path.endsWith('durations.json'))
      .sort()
      .map((path) => readDurations(join(lanes, path)));
    if (records.length !== SHARD_COUNT || records.some((record) => !Object.keys(record).length))
      throw new Error(`expected ${SHARD_COUNT} duration records`);
    writeJson(output, {
      schemaVersion: DURATIONS_VERSION,
      durations: Object.assign({}, ...records),
    });
  },
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [name, ...args] = process.argv.slice(2);
  try {
    if (!Object.hasOwn(commands, name)) throw new Error(`Use ${Object.keys(commands).join(', ')}`);
    commands[name](args);
  } catch (error) {
    process.stderr.write(`Mobile shard assignment failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
