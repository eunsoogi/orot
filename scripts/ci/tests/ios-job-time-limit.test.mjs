import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { jobLimitSeconds, readStages, stageDeadlineSeconds } from '../ios-job-stages.mjs';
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
