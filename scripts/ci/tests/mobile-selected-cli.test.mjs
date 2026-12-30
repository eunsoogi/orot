import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { listMobileTestFiles } from '../mobile-direct-reader-inventory.mjs';
import { createSelectedDispatch, selectedLaneReceipt } from '../mobile-selected-dispatch.mjs';
import { pullRequest } from './mobile-selection-fixtures.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const cli = join(root, 'scripts/ci/run-mobile-selection.mjs');
const REVISION = 'c'.repeat(40);
const runId = '123';
const attempt = '1';

function inDirectory(run) {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-selection-cli-'));
  const write = (name, value) => {
    const path = join(directory, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  const command = (args, env = {}) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GITHUB_SHA: REVISION,
        GITHUB_RUN_ID: runId,
        GITHUB_RUN_ATTEMPT: attempt,
        ...env,
      },
    });
  try {
    return run({ directory, write, command });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('the planner runs and reports every mobile test while no report qualifies', () => {
  inDirectory(({ directory, write, command }) => {
    const output = join(directory, 'output');
    writeFileSync(output, '');
    const result = command(['plan', directory], {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: write('event.json', pullRequest()),
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_OUTPUT: output,
      OROT_FULL_MOBILE_TESTS: 'true',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      readFileSync(output, 'utf8'),
      'mobile_mode=full\nmobile_lanes=mobile-1 mobile-2 mobile-3 mobile-4 mobile-5\n',
    );
    const plan = JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'));
    const tests = listMobileTestFiles(root);
    assert.deepEqual(Object.keys(plan.tests), tests);
    assert.equal(plan.counts.run, tests.length);
    assert.notEqual(command(['list', join(directory, 'plan.json')]).status, 0);
    // Without event details the planner fails, and the required check fails with it.
    assert.notEqual(command(['plan', directory], { GITHUB_OUTPUT: output }).status, 0);
  });
});

test('the selected lane and its gate fail on a missing, failed or partial result', () => {
  const tests = listMobileTestFiles(root);
  const [first] = tests;
  const plan = {
    schemaVersion: 1,
    revision: REVISION,
    mode: 'selected',
    counts: { run: 1, reuse: 0, skip: tests.length - 1 },
    tests: Object.fromEntries(
      tests.map((name) => [
        name,
        name === first
          ? { action: 'run', reason: 'affected' }
          : { action: 'skip', reason: 'not-affected' },
      ]),
    ),
  };
  plan.dispatch = createSelectedDispatch(plan, { revision: REVISION, runId, attempt });
  const lane = Object.keys(plan.dispatch.lanes).find((key) => plan.dispatch.lanes[key].length);
  const artifact = `lane/ci-unit-component-${lane}-${runId}-${attempt}`;
  const passed = { complete: true, totalSuites: 1, passedTests: [first], failedTests: [] };
  const verify = (results, overrides = {}) =>
    inDirectory(({ directory, write, command }) => {
      mkdirSync(join(directory, 'lane'));
      if (results) {
        write(`${artifact}/jest-sanitized.json`, results);
        write(
          `${artifact}/selected-lane.json`,
          selectedLaneReceipt({ plan, tests, revision: REVISION, runId, attempt }, lane, results),
        );
      }
      return command([
        'verify',
        write('plan.json', { ...plan, ...overrides }),
        join(directory, 'lane'),
      ]).status;
    });
  assert.equal(verify(passed), 0);
  assert.notEqual(verify(null), 0);
  assert.notEqual(verify({ ...passed, complete: false }), 0);
  assert.notEqual(verify({ ...passed, passedTests: [], failedTests: [first] }), 0);
  assert.notEqual(verify(passed, { revision: 'd'.repeat(40) }), 0);
  inDirectory(({ directory, write, command }) => {
    const planPath = write('plan.json', plan);
    const listed = command(['list', planPath, lane]);
    assert.equal(listed.stdout, `${join(root, first)}\n`);
    assert.notEqual(command(['list', planPath, 'packages']).status, 0);
    const sanitized = write('sanitized.json', passed);
    const receipt = join(directory, 'receipt.json');
    const raw = {
      success: true,
      numTotalTestSuites: 1,
      numPassedTestSuites: 1,
      testResults: [{ name: first, status: 'passed' }],
    };
    assert.equal(
      command(['receipt', planPath, lane, write('raw.json', raw), sanitized, receipt]).status,
      0,
    );
    assert.equal(JSON.parse(readFileSync(receipt, 'utf8')).lane, lane);
    for (const bad of [
      { success: false },
      { numTotalTestSuites: 2 },
      { numPassedTestSuites: 0 },
      { testResults: [...raw.testResults, ...raw.testResults] },
    ])
      assert.notEqual(
        command([
          'receipt',
          planPath,
          lane,
          write('raw.json', { ...raw, ...bad }),
          sanitized,
          receipt,
        ]).status,
        0,
      );
  });
});
