import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MOBILE_SHARD_COUNT } from '../mobile-selection-plan.mjs';
import { LONG_TEST_SECONDS, longUnlistedTests } from '../warn-long-mobile-tests.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { FIXED_SHARDS } = createRequire(import.meta.url)('../../jest/shard-sequencer.cjs');
const [listed] = Object.keys(FIXED_SHARDS);
const suite = (name, seconds, status = 'passed') => ({
  name: join(root, 'apps/mobile', name),
  startTime: 1_000,
  endTime: 1_000 + seconds * 1_000,
  status,
});

/** Run the real lane script with a stand-in for pnpm that leaves the given Jest result. */
function runLane(lane, testResults, status) {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-long-tests-'));
  try {
    const bin = join(directory, 'bin');
    mkdirSync(bin);
    const result = JSON.stringify({ numTotalTestSuites: testResults?.length, testResults });
    writeFileSync(
      join(bin, 'pnpm'),
      `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
writeFileSync(${JSON.stringify(join(directory, 'args.json'))}, JSON.stringify(args));
const output = args.find((arg) => arg.startsWith('--outputFile=')).slice('--outputFile='.length);
if (${Boolean(testResults)}) writeFileSync(output, ${JSON.stringify(result)});
console.log('Test Suites: 1 passed, 1 total\\nTests: 1 passed, 1 total');
process.exit(${status});
`,
      { mode: 0o755 },
    );
    const artifacts = relative(root, join(directory, 'artifacts'));
    const run = spawnSync('scripts/ci/run-test-suite.sh', [lane, artifacts], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        OROT_JEST_CACHE_DIR: '',
      },
    });
    const args = JSON.parse(readFileSync(join(directory, 'args.json'), 'utf8'));
    return { args, output: run.stdout + run.stderr, status: run.status };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('only unlisted files over the limit are long', () => {
  const testResults = [
    suite('src/long.test.ts', LONG_TEST_SECONDS + 1),
    suite('src/atLimit.test.ts', LONG_TEST_SECONDS),
    suite(listed, LONG_TEST_SECONDS * 3),
  ];
  assert.deepEqual(longUnlistedTests({ testResults }), [
    { name: 'src/long.test.ts', seconds: LONG_TEST_SECONDS + 1 },
  ]);
  assert.deepEqual(longUnlistedTests({}), []);
});

test('a warning names every long file and leaves the exit code of the shard alone', () => {
  const results = [
    suite('src/long.test.ts', 201),
    suite('src/longer.test.ts', 400),
    suite(listed, 900),
  ];
  for (const status of [0, 1, 7]) {
    const run = runLane('mobile-1', results, status);
    const warnings = run.output.split('\n').filter((line) => line.startsWith('::warning '));
    assert.equal(run.status, status, run.output);
    assert.equal(warnings.length, 2, run.output);
    assert.match(warnings[0], /::src\/long\.test\.ts took 201 s/);
    assert.match(warnings[1], /::src\/longer\.test\.ts took 400 s/);
  }
  // Without a readable result there is nothing to warn about, and the shard ends as Jest did.
  for (const status of [0, 1]) {
    const run = runLane('mobile-1', undefined, status);
    assert.equal(run.status, status, run.output);
    assert.doesNotMatch(run.output, /^::warning /m);
    assert.match(run.output, /Long test files were not checked/);
  }
});

test('every shard splits with the same list', () => {
  for (let shard = 1; shard <= MOBILE_SHARD_COUNT; shard += 1) {
    const { args } = runLane(`mobile-${shard}`, [suite('src/a.test.ts', 1)], 0);
    assert.ok(args.includes(`--shard=${shard}/${MOBILE_SHARD_COUNT}`));
    const [sequencer] = args.filter((arg) => arg.startsWith('--testSequencer='));
    assert.equal(relative(root, sequencer.split('=')[1]), 'scripts/jest/shard-sequencer.cjs');
  }
});
