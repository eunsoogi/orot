import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { jobLimitSeconds, readStages, stageDeadlineSeconds } from '../ios-job-stages.mjs';
import { fixture } from './fixtures/ios-test-runner.mjs';
import { expandedActionSteps, workflow } from './fixtures/ios-workflow.mjs';

test('an XCTest invocation that never finishes fails and still collects its diagnostics', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-test-limit-'));
  const stages = join(directory, 'stages.jsonl');
  const result = fixture(0, 'core', 'all', undefined, {
    OROT_RUNNER_FIXTURE_UNFINISHED: '1',
    OROT_JOB_STARTED_AT_MS: String(
      Date.now() - stageDeadlineSeconds['test-invocation'] * 1000 + 3000,
    ),
    OROT_JOB_STAGES: stages,
  });
  try {
    assert.equal(result.outcome.status, 124, result.outcome.stderr);
    assert.match(result.outcome.stderr, /IOS_TEST_TIME_LIMIT/);
    assert.match(readFileSync(result.result + '.app.log', 'utf8'), /fixture app diagnostic/);
    assert.match(result.outcome.stdout, /IOS_TEST_STAGE elapsed_ms=\d+ exit=124/);
    assert.deepEqual(
      readStages(stages).map(({ stage, bundle, event, outcome }) => [
        stage,
        bundle,
        event,
        outcome,
      ]),
      [
        ['test-invocation', 'result.xcresult', 'started', undefined],
        ['test-invocation', 'result.xcresult', 'stopping', undefined],
        ['test-invocation', 'result.xcresult', 'finished', 'timed-out'],
      ],
    );
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
    rmSync(directory, { recursive: true, force: true });
  }
});

test('test deadlines leave time for the result bundle and its upload inside the 20-minute job', () => {
  const limit = stageDeadlineSeconds;
  // Forty-five seconds for the result bundle and ten for the bounded app log come before the backstop.
  assert.ok(limit['test-invocation'] + 45 + 10 <= limit.tests);
  assert.equal(limit['app-preparation'], limit.tests);
  assert.equal(limit['speech-assets'], limit.tests);
  // A stopped test has passed this deadline, so its slow export never starts.
  assert.ok(limit['attachment-export'] < limit['test-invocation'] + 45);
  assert.ok(limit.tests + 20 <= limit['simulator-cleanup']);
  assert.ok(limit['simulator-cleanup'] + 20 <= jobLimitSeconds);
});

const testLists = {
  'ios-focused.yml': () => workflow('.github/workflows/ios-focused.yml').jobs.execution.steps,
  'ios-test-cohort-run': () =>
    workflow('.github/actions/ios-test-cohort-run/action.yml').runs.steps,
};

test('every test job command runs through a limited stage', () => {
  const commands =
    /ios-test-products\.mjs verify|ios-test-simulator\.mjs|prepare-ios-test-ui\.mjs|run-ios-(?:tests|test-cohort)\.mjs|run-ios-focused-tests\.sh|xcresulttool/;
  let limited = 0;
  for (const step of Object.values(testLists).flatMap((list) => list()))
    for (const line of (step.run ?? '').split('\n').filter((value) => commands.test(value))) {
      const stage = /run-ios-stage\.mjs ([a-z-]+) -- /.exec(line)?.[1];
      assert.ok(stageDeadlineSeconds[stage], 'Unlimited command: ' + line);
      // The Speech asset step verifies results after its stage, so it cannot replace its shell.
      if (stage !== 'speech-assets') assert.match(line, /^\s*exec node /);
      limited += 1;
    }
  assert.equal(limited, 11);
});

test('an unfinished test uploads its evidence before slower collection and cleanup', () => {
  for (const [name, list] of Object.entries(testLists)) {
    const steps = list();
    const find = (match) => steps.findIndex(match);
    const run = find((step) => /run-ios-stage\.mjs tests -- /.test(step.run ?? ''));
    const early = find((step) => step.uses?.endsWith('/ios-unfinished-evidence'));
    const cleanup = find((step) => step.run?.includes('ios-test-simulator.mjs cleanup'));
    const report = find((step) => step.run?.includes('ios-stage-report.mjs'));
    const upload = find((step) => /diagnostics/.test(step.name ?? '') && step.uses);
    assert.equal(early, run + 1, name);
    assert.equal(steps[early].if, 'failure() || cancelled()');
    assert.ok(early < cleanup && cleanup < report && report < upload, name);
    for (const index of [cleanup, report, upload]) assert.equal(steps[index].if, 'always()');
    const { uses } = steps[upload];
    const [saved] = uses.startsWith('./')
      ? expandedActionSteps(uses + '/action.yml')
      : [steps[upload]];
    assert.equal(saved.if, 'always()');
    assert.match(saved.with.path, /\*\.jsonl/);
  }
  const { steps: evidence } = workflow('.github/actions/ios-unfinished-evidence/action.yml').runs;
  assert.match(evidence[0].run, /ios-stage-report\.mjs/);
  for (const step of evidence) assert.equal(step.if, 'always()');
  for (const name of ['*.log', '*.json', '*.jsonl', '*.xcresult', 'results'])
    assert.ok(evidence[1].with.path.includes('/' + name + '\n'), name);
});
