import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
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

const buildStep = (command) => () =>
  workflow('.github/actions/ios-test-products-build/action.yml').runs.steps.find((step) =>
    step.run?.includes(command),
  );
const steps = {
  'focused test': () =>
    workflow('.github/workflows/ios-focused.yml').jobs.execution.steps.find((step) =>
      step.run?.includes('run-ios-focused-tests.sh'),
    ),
  'cohort test': () =>
    workflow('.github/actions/ios-test-cohort-run/action.yml').runs.steps.find((step) =>
      step.run?.includes('run-ios-test-cohort.mjs'),
    ),
  compile: buildStep('build-ios-tests.mjs'),
  packaging: buildStep('ios-test-products.mjs create'),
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
    ['compile', 'compile'],
    ['packaging', 'packaging'],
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

/** Replace `ps` for one real stage runner. The stop must not wait for it. */
function stageWithProcessList(script, command) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-stalled-list-'));
  writeFileSync(join(directory, 'ps'), script, { mode: 0o755 });
  const stages = join(directory, 'stages.jsonl');
  const started = Date.now();
  const result = spawnSync(
    process.execPath,
    ['scripts/ci/run-ios-stage.mjs', 'packaging', '--', process.execPath, '-e', command],
    {
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        PATH: directory + ':' + process.env.PATH,
        OROT_JOB_STARTED_AT_MS: startedFor('packaging', 1000),
        OROT_JOB_STAGES: stages,
      },
    },
  );
  const elapsedMs = Date.now() - started;
  const records = readStages(stages);
  rmSync(directory, { recursive: true, force: true });
  return { result, elapsedMs, records };
}

test('a process list that never answers does not delay the interrupt or the end of a stage', () => {
  // The list ignores its own timeout signal, as a command on a stalled host does.
  const { result, elapsedMs, records } = stageWithProcessList(
    `#!/bin/bash\ntrap '' TERM\nfor _ in {1..100}; do /bin/sleep 0.2; done\n`,
    'process.on("SIGINT", () => { console.log("interrupted"); process.exit(0); }); setInterval(() => {}, 1000)',
  );
  assert.equal(result.status, 124, result.stderr);
  assert.match(result.stdout, /interrupted/);
  assert.equal(records.at(-1).outcome, 'timed-out');
  assert.ok(elapsedMs < 12_000, String(elapsedMs));
});

test('a command that ignores the interrupt is killed even without a process list', () => {
  const { result, elapsedMs } = stageWithProcessList(
    '#!/bin/bash\nexit 1\n',
    'process.on("SIGINT", () => {}); setInterval(() => {}, 1000)',
  );
  assert.equal(result.status, 124, result.stderr);
  assert.ok(elapsedMs < 12_000, String(elapsedMs));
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

test('build deadlines leave upload time inside the 20-minute job', () => {
  assert.equal(jobLimitSeconds, 1200);
  assert.ok(stageDeadlineSeconds.compile + 25 <= stageDeadlineSeconds.packaging);
  assert.ok(stageDeadlineSeconds.packaging < jobLimitSeconds);
});

test('both build jobs limit their commands, record the product upload and always keep evidence', () => {
  const action = workflow('.github/actions/ios-test-products-build/action.yml').runs.steps;
  const commands = action.filter((step) =>
    /build-ios-tests\.mjs|ios-test-products\.mjs create/.test(step.run ?? ''),
  );
  assert.deepEqual(
    commands.map(
      (step) => /^exec node scripts\/ci\/run-ios-stage\.mjs ([a-z]+) -- /.exec(step.run)?.[1],
    ),
    ['compile', 'packaging'],
  );
  for (const list of [
    workflow('.github/workflows/ios-focused.yml').jobs.products.steps,
    workflow('.github/workflows/ios-test-products-build.yml').jobs.validation.steps,
  ]) {
    const products = list.findLastIndex(
      (step) => step.with?.path?.includes('product-artifact') && !step.if,
    );
    const mark = list.findIndex((step) => step.run?.endsWith('ios-job-stages.mjs mark upload'));
    const report = list.findIndex((step) => step.run?.includes('ios-stage-report.mjs'));
    const upload = list.findIndex((step) => /diagnostics/.test(step.name ?? '') && step.uses);
    assert.ok(products >= 0 && products < mark && mark < report && report < upload);
    assert.equal(list[report].if, 'always()');
    assert.equal(list[upload].if, 'always()');
    for (const name of ['*.log', '*.jsonl', 'stage-times.json'])
      assert.ok(list[upload].with.path.includes('/' + name + '\n'), name);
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
    assert.match(steps[upload].with.path, /\*\.jsonl/);
  }
  const { steps: evidence } = workflow('.github/actions/ios-unfinished-evidence/action.yml').runs;
  assert.match(evidence[0].run, /ios-stage-report\.mjs/);
  for (const step of evidence) assert.equal(step.if, 'always()');
  for (const name of ['*.log', '*.json', '*.jsonl', '*.xcresult', 'results'])
    assert.ok(evidence[1].with.path.includes('/' + name + '\n'), name);
});
