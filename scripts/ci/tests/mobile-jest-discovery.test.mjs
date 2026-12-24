import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';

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

/** Load the sequencer that Jest itself uses for --shard; pnpm keeps it below Jest's own packages. */
function loadJestSequencer() {
  let load = createRequire(path.join(mobileRoot, 'package.json'));
  for (const name of ['jest', '@jest/core', 'jest-config'])
    load = createRequire(load.resolve(`${name}/package.json`));
  return load('@jest/test-sequencer').default;
}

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
    listJestSuites([...command, `--shard=${id}/${MOBILE_SHARD_COUNT}`]),
  );
  assert.ok(shards.every((shard) => shard.length > 0));
  assert.deepEqual(partitionProblems(shards, all), []);
  // The same check must notice a suite that one shard lost and one that two shards ran.
  const [suite] = shards[0];
  assert.deepEqual(partitionProblems([shards[0].slice(1), ...shards.slice(1)], all), [suite]);
  assert.deepEqual(partitionProblems([...shards, [suite]], all), [suite]);
});

test('new and renamed suites also run in exactly one shard', () => {
  const Sequencer = loadJestSequencer();
  const suites = Array.from({ length: 50 }, (_, index) => `src/existing${index}.test.ts`);
  const added = [...suites, 'src/added.test.ts', '__tests__/added.test.tsx'];
  const renamed = [...suites.slice(1), 'src/renamed.test.ts'];
  for (const discovered of [suites, added, renamed]) {
    const tests = discovered.map((suite) => ({
      path: path.join(mobileRoot, suite),
      context: { config: { rootDir: mobileRoot } },
    }));
    const split = (order) =>
      SHARDS.map((shardIndex) =>
        new Sequencer()
          .shard(order, { shardIndex, shardCount: MOBILE_SHARD_COUNT })
          .map((entry) => path.relative(mobileRoot, entry.path)),
      );
    assert.deepEqual(partitionProblems(split(tests), discovered), []);
    // Each job discovers files on its own, so the order of discovery must not matter.
    assert.deepEqual(split([...tests].reverse()), split(tests));
  }
});
