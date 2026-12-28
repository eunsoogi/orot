import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';

const require = createRequire(import.meta.url);
const sequencerPath = require.resolve('../../jest/shard-sequencer.cjs');
const ShardSequencer = require(sequencerPath);
const { FIXED_SHARDS } = ShardSequencer;
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SHARDS = Array.from({ length: MOBILE_SHARD_COUNT }, (_, index) => index + 1);
const mobileRoot = path.join(repositoryRoot, 'apps/mobile');

function listJestSuites(args) {
  const output = execFileSync('pnpm', args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });

  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => path.isAbsolute(line))
    .map((suite) => path.normalize(suite))
    .sort();
}

function mobileE2eFixtureEntries() {
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'apps/mobile/e2e'],
    { cwd: repositoryRoot, encoding: 'utf8' },
  );

  return files
    .split(/\r?\n/)
    .filter((file) => /(?:^|\/)[^/]*Entry\.[cm]?[jt]sx?$/i.test(file))
    .map((file) => path.resolve(repositoryRoot, file));
}

function usesJestTestNaming(suite) {
  const relativePath = path.relative(mobileRoot, suite).split(path.sep).join('/');

  // Match Jest's standard testMatch shape without accepting Metro entry modules as suites.
  return (
    /(?:^|\/)__tests__\/.+\.[jt]sx?$/.test(relativePath) ||
    /(?:^|\/)(?:[^/]+\.)?(?:test|spec)\.[jt]sx?$/.test(relativePath)
  );
}

/** Name every suite that does not run exactly once across the shards. */
function partitionProblems(shards, expected) {
  const runs = new Map(expected.map((suite) => [suite, 0]));
  for (const suite of shards.flat()) runs.set(suite, (runs.get(suite) ?? 0) + 1);
  return [...runs].filter(([, count]) => count !== 1).map(([suite]) => suite);
}

/** Split the suites as the five jobs do, with a list of fixed shards that a case may replace. */
function split(suites, fixedShards = FIXED_SHARDS) {
  const tests = suites.map((suite) => ({
    path: path.join(mobileRoot, suite),
    context: { config: { rootDir: mobileRoot } },
  }));
  return SHARDS.map((shardIndex) => {
    const sequencer = Object.assign(new ShardSequencer(), { fixedShards });
    return sequencer
      .shard(tests, { shardIndex, shardCount: MOBILE_SHARD_COUNT })
      .map((entry) => path.relative(mobileRoot, entry.path))
      .sort();
  });
}

const shardOf = (shards, suite) => shards.findIndex((shard) => shard.includes(suite)) + 1;
const missingEntries = (suites, fixedShards) =>
  Object.keys(fixedShards).filter((suite) => !suites.includes(suite));

test('default mobile Jest discovery includes every suite and excludes fixture entries', () => {
  // Compare the real package script with raw Jest discovery so a new test file cannot be hidden by its default route.
  const defaultSuites = listJestSuites(['--filter', '@orot/mobile', 'test:unit', '--listTests']);
  const allSuites = listJestSuites([
    '--filter',
    '@orot/mobile',
    'exec',
    'jest',
    '--config',
    'jest.config.js',
    '--runInBand',
    '--listTests',
  ]);

  assert.equal(new Set(defaultSuites).size, defaultSuites.length);
  assert.equal(new Set(allSuites).size, allSuites.length);
  assert.deepEqual(defaultSuites, allSuites);
  assert.ok(allSuites.every(usesJestTestNaming));

  const requiredHelperSuites = [
    path.join(mobileRoot, 'e2e/microphoneMeteringProbeSupport.test.ts'),
    path.join(mobileRoot, 'e2e/transcription/recordingExportProbeDiagnostics.test.ts'),
  ];
  for (const suite of requiredHelperSuites) {
    assert.equal(defaultSuites.filter((discovered) => discovered === suite).length, 1);
  }

  // Metro fixture entry modules are runtime inputs, not Jest suites.
  const discoveredSet = new Set(allSuites);
  assert.deepEqual(
    mobileE2eFixtureEntries().filter((entry) => discoveredSet.has(entry)),
    [],
  );
});

test('the mobile CI shards partition the default Jest inventory without omissions or overlap', () => {
  const command = ['--filter', '@orot/mobile', 'test:unit', '--listTests'];
  const all = listJestSuites(command);
  const shards = SHARDS.map((id) =>
    listJestSuites([
      ...command,
      `--shard=${id}/${MOBILE_SHARD_COUNT}`,
      `--testSequencer=${sequencerPath}`,
    ]),
  );
  assert.ok(shards.every((shard) => shard.length > 0));
  assert.deepEqual(partitionProblems(shards, all), []);
  const suites = all.map((suite) => path.relative(mobileRoot, suite));
  // An old entry silently gives up its place, and several of them can make one shard too long.
  assert.deepEqual(
    missingEntries(suites, FIXED_SHARDS),
    [],
    'Correct or remove these entries of scripts/jest/shard-sequencer.cjs',
  );
  // A rerun of one job splits again from the same files, and must select what the first run did.
  assert.deepEqual(
    shards.map((shard) => shard.map((suite) => path.relative(mobileRoot, suite))),
    split([...suites].reverse()),
  );
  for (const [suite, shard] of Object.entries(FIXED_SHARDS))
    assert.equal(shardOf(split(suites), suite), shard, suite);
  // The same check must notice a suite that one shard lost and one that two shards ran.
  const [suite] = shards[0];
  assert.deepEqual(partitionProblems([shards[0].slice(1), ...shards.slice(1)], all), [suite]);
  assert.deepEqual(partitionProblems([...shards, [suite]], all), [suite]);
});

test('new, renamed, deleted and wrongly listed suites run in exactly one shard', () => {
  const others = Array.from({ length: 50 }, (_, index) => `src/existing${index}.test.ts`);
  const [listed, ...rest] = Object.keys(FIXED_SHARDS);
  const suites = [...others, listed, ...rest];
  const cases = {
    unchanged: suites,
    added: [...suites, 'src/added.test.ts', '__tests__/added.test.tsx'],
    renamed: [...others.slice(1), 'src/renamed.test.ts', listed, ...rest],
    'listed file renamed': [...others, 'src/renamedLong.test.ts', ...rest],
    'listed file deleted': [...others, ...rest],
    'no listed file': others,
  };
  for (const [name, discovered] of Object.entries(cases)) {
    assert.deepEqual(partitionProblems(split(discovered), discovered), [], name);
    // Each job discovers files on its own, so the order of discovery must not matter.
    assert.deepEqual(split([...discovered].reverse()), split(discovered), name);
  }
  // A shard that does not exist must not lose the file.
  for (const shard of [0, MOBILE_SHARD_COUNT + 1, 1.5, '2', null])
    assert.deepEqual(partitionProblems(split(suites, { [listed]: shard }), suites), []);
  // Only listed files leave the shard that Jest gives them.
  const plain = split(suites, {});
  for (const suite of others)
    assert.equal(shardOf(split(suites), suite), shardOf(plain, suite), suite);
});

test('an entry for a file that does not exist is reported until it is corrected', () => {
  const suites = ['src/kept.test.ts', 'src/renamed.test.ts'];
  assert.deepEqual(missingEntries(suites, { 'src/kept.test.ts': 1, 'src/old.test.ts': 2 }), [
    'src/old.test.ts',
  ]);
  assert.deepEqual(missingEntries(suites, { 'src/kept.test.ts': 1, 'src/renamed.test.ts': 2 }), []);
});
