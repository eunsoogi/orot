import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { jobLimitSeconds, readStages, stageDeadlineSeconds } from '../ios-job-stages.mjs';
import { fixture } from './fixtures/ios-test-runner.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

/** Place the job start so that the given stage has only this much time left. */
const startedFor = (stage, remainingMs) =>
  String(Date.now() - stageDeadlineSeconds[stage] * 1000 + remainingMs);

const steps = {
  'focused test': () =>
    workflow('.github/workflows/ios-focused.yml').jobs.execution.steps.find((step) =>
      step.run?.includes('run-ios-focused-tests.sh'),
    ),
  'cohort test': () =>
    workflow('.github/actions/ios-test-cohort-run/action.yml').runs.steps.find((step) =>
      step.run?.includes('run-ios-test-cohort.mjs'),
    ),
  'product build': () =>
    workflow('.github/actions/ios-test-products-build/action.yml').runs.steps.find((step) =>
      step.run?.includes('build-ios-tests.mjs'),
    ),
};

/** Run the exact workflow command. Only the Apple-facing drivers are replaced, by a process that never ends. */
function startStep(step, environment) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-job-limit-'));
  const bin = join(directory, 'bin');
  const pidFile = join(directory, 'driver.pid');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'node'),
    `#!/bin/bash
if [[ "$1" == */run-ios-stage.mjs ]]; then exec ${JSON.stringify(process.execPath)} "$@"; fi
echo $$ > ${JSON.stringify(pidFile)}
exec ${JSON.stringify(process.execPath)} -e 'process.on("SIGINT", () => {}); setInterval(() => {}, 1000)'
`,
    { mode: 0o755 },
  );
  const stages = join(directory, 'stages.jsonl');
  // Logs stay in the temporary directory while repository scripts keep their relative paths.
  const run = step.run.replaceAll('artifacts/', directory + '/artifacts/');
  const child = spawn('/bin/bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', run], {
    stdio: 'ignore',
    env: {
      ...process.env,
      PATH: bin + ':' + process.env.PATH,
      MODE: 'local-model',
      PROFILE: 'local-model',
      TEST_ID: '',
      COHORT: 'local-model',
      TEST_RUN: 'products.xctestrun',
      OROT_JOB_STAGES: stages,
      ...environment,
    },
  });
  const exit = new Promise((accept) =>
    child.once('exit', (code, signal) => accept({ code, signal })),
  );
  const driver = async () => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const pid = existsSync(pidFile) && Number(readFileSync(pidFile, 'utf8'));
      if (pid) return pid;
      await delay(25);
    }
    throw new Error('The replaced driver did not start');
  };
  const dispose = async () => {
    child.kill('SIGKILL');
    if (existsSync(pidFile)) {
      try {
        process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    rmSync(directory, { recursive: true, force: true });
  };
  return { child, exit, driver, dispose, records: () => readStages(stages) };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

const within = (promise, ms) =>
  Promise.race([promise, delay(ms, { code: 'still-running' }, { ref: false })]);

// The steps are independent and mostly wait, so they run together.
describe('workflow steps', { concurrency: true }, () => {
  for (const [name, stage] of [
    ['focused test', 'tests'],
    ['cohort test', 'tests'],
    ['product build', 'compile'],
  ]) {
    test(`a ${name} step that never finishes fails before the job limit and records its stage`, async () => {
      const started = startStep(steps[name](), {
        OROT_JOB_STARTED_AT_MS: startedFor(stage, 1500),
        GITHUB_ACTIONS: 'true',
      });
      try {
        const pid = await started.driver();
        assert.deepEqual(await within(started.exit, 20000), { code: 124, signal: null });
        assert.equal(alive(pid), false);
        const records = started.records();
        assert.deepEqual(
          records.map((record) => [record.stage, record.event, record.outcome]),
          [
            [stage, 'started', undefined],
            [stage, 'stopping', 'timed-out'],
            [stage, 'finished', 'timed-out'],
          ],
        );
      } finally {
        await started.dispose();
      }
    });

    test(`a cancelled ${name} step stops its command and never succeeds`, async () => {
      const started = startStep(steps[name](), {
        OROT_JOB_STARTED_AT_MS: String(Date.now()),
        GITHUB_ACTIONS: 'true',
      });
      try {
        const pid = await started.driver();
        // The runner signals the step's main process only, then kills it after 7.5 seconds.
        started.child.kill('SIGINT');
        assert.deepEqual(await within(started.exit, 7500), { code: 130, signal: null });
        assert.equal(alive(pid), false);
        assert.equal(started.records().at(-1).outcome, 'cancelled');
      } finally {
        await started.dispose();
      }
    });
  }
});

test('an XCTest invocation that never finishes fails and still collects its diagnostics', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-test-limit-'));
  const stages = join(directory, 'stages.jsonl');
  const result = fixture(0, 'core', 'all', undefined, {
    OROT_RUNNER_FIXTURE_UNFINISHED: '1',
    OROT_JOB_STARTED_AT_MS: startedFor('test-invocation', 3000),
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

test('stage limits keep the evidence order and leave upload time inside the 20-minute job', () => {
  const limit = stageDeadlineSeconds;
  assert.equal(jobLimitSeconds, 1200);
  // Fifty seconds for the result bundle and thirty for the bounded app log come before the backstop.
  assert.ok(limit['test-invocation'] + 50 + 30 <= limit.tests);
  assert.equal(limit['app-preparation'], limit.tests);
  assert.equal(limit['speech-assets'], limit.tests);
  assert.ok(limit.tests + 15 <= limit['attachment-export']);
  assert.ok(limit['attachment-export'] + 30 <= limit['simulator-cleanup']);
  assert.ok(limit['simulator-cleanup'] + 30 <= jobLimitSeconds);
  assert.ok(limit.compile + 25 <= limit.packaging);
  assert.ok(limit.packaging < jobLimitSeconds);
});

test('every Mac test and build command runs through a limited stage and always uploads its record', () => {
  const lists = [
    workflow('.github/workflows/ios-focused.yml').jobs.products.steps,
    workflow('.github/workflows/ios-focused.yml').jobs.execution.steps,
    workflow('.github/workflows/ios-test-products-build.yml').jobs.validation.steps,
    workflow('.github/actions/ios-test-cohort-run/action.yml').runs.steps,
    workflow('.github/actions/ios-test-products-build/action.yml').runs.steps,
  ];
  const commands =
    /build-ios-tests\.mjs|ios-test-products\.mjs (?:create|verify)|ios-test-simulator\.mjs|prepare-ios-test-ui\.mjs|run-ios-(?:tests|test-cohort)\.mjs|run-ios-focused-tests\.sh|xcresulttool/;
  let limited = 0;
  for (const step of lists.flat())
    for (const line of (step.run ?? '').split('\n').filter((value) => commands.test(value))) {
      const stage = /run-ios-stage\.mjs ([a-z-]+) -- /.exec(line)?.[1];
      assert.ok(stageDeadlineSeconds[stage], 'Unlimited command: ' + line);
      // The Speech asset step verifies results after its stage, so it cannot replace its shell.
      if (stage !== 'speech-assets') assert.match(line, /^\s*exec node /);
      limited += 1;
    }
  assert.equal(limited, 13);
  for (const list of lists.slice(0, 4)) {
    const report = list.findIndex((step) => step.run?.includes('ios-stage-report.mjs'));
    const upload = list.findIndex((step) => /diagnostics/.test(step.name ?? '') && step.uses);
    assert.equal(list[report].if, 'always()');
    assert.equal(list[upload].if, 'always()');
    assert.ok(report >= 0 && report < upload);
    assert.match(list[upload].with.path, /\*\.jsonl/);
    assert.match(list[upload].with.path, /stage-times\.json|\*\.json(?:\n|$)/);
  }
});

test('an unfinished test uploads its evidence before slower collection and cleanup', () => {
  for (const [list, cleanup] of [
    [
      workflow('.github/workflows/ios-focused.yml').jobs.execution.steps,
      'Export integration evidence attachments',
    ],
    [
      workflow('.github/actions/ios-test-cohort-run/action.yml').runs.steps,
      'Remove only the owned destination',
    ],
  ]) {
    const early = list.findIndex((step) => step.uses?.endsWith('/ios-unfinished-evidence'));
    const run = list.findIndex((step) => /run-ios-stage\.mjs tests -- /.test(step.run ?? ''));
    assert.equal(early, run + 1);
    assert.equal(list[early + 1].name, cleanup);
    assert.equal(list[early].if, 'failure() || cancelled()');
  }
  const { steps: evidence } = workflow('.github/actions/ios-unfinished-evidence/action.yml').runs;
  assert.match(evidence[0].run, /ios-stage-report\.mjs/);
  for (const step of evidence) assert.equal(step.if, 'always()');
  for (const name of ['*.log', '*.json', '*.jsonl', '*.xcresult', 'results'])
    assert.ok(evidence[1].with.path.includes('/' + name + '\n'), name);
});
