import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import { iosTestCohort } from '../ios-test-cohorts.mjs';
import { readStages, stageDeadlineSeconds, stageLimitSeconds } from '../ios-job-stages.mjs';
import { markStalledCase } from '../ios-stage-report.mjs';
import { hostConnectionTest } from '../ios-test-preparation-contract.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const definition = iosTestCohort('questions');
const [profile] = definition.profiles;
const owner = {
  runtime: definition.config.runtime,
  device: definition.config.device,
  cohort: 'questions',
  profiles: definition.profiles,
  name: 'OrotTests-cohort-questions-fixture',
  udid: '11111111-2222-4333-8444-555555555555',
};
const inventory = {
  runtimes: [{ identifier: owner.runtime, isAvailable: true }],
  devices: {
    [owner.runtime]: [
      { udid: owner.udid, name: owner.name, deviceTypeIdentifier: owner.device, state: 'Booted' },
    ],
  },
};
const [target, suite, name] = hostConnectionTest.split('/');
const hostCase = `Test Case '-[${target}.${suite} ${name}]'`;

// Only Apple's commands are replaced. The first test starts, never ends, and is reported as failed when interrupted.
const appleCommand = (directory) => `#!${process.execPath}
const name = require('node:path').basename(process.argv[1]);
require('node:fs').appendFileSync(${JSON.stringify(join(directory, 'calls'))}, name + '\\n');
if (name === 'xcodebuild') {
  console.log(${JSON.stringify(hostCase + ' started.')});
  process.on('SIGINT', () => { console.log(${JSON.stringify(hostCase + ' failed (400.000 seconds).')}); process.exit(65); });
  setInterval(() => {}, 1000);
} else if (process.argv.includes('list')) console.log(${JSON.stringify(JSON.stringify(inventory))});
`;
const lists = {
  focused: [
    () => workflow('.github/workflows/ios-focused.yml').jobs.execution.steps,
    'prepare-ios-test-ui.mjs',
    'artifacts/ios-focus',
  ],
  cohort: [
    () => workflow('.github/actions/ios-test-cohort-run/action.yml').runs.steps,
    'run-ios-test-cohort.mjs',
    'artifacts/ios-cohort',
  ],
};

/** Run the exact workflow step. Waiting 480 seconds is replaced by a short wait for that exact delay only. */
function runPreparation(kind) {
  const [steps, command, evidence] = lists[kind];
  const directory = mkdtempSync(join(tmpdir(), 'orot-preparation-stall-'));
  const paths = { directory, evidence: join(directory, evidence), bin: join(directory, 'bin') };
  mkdirSync(paths.bin);
  mkdirSync(paths.evidence, { recursive: true });
  for (const tool of ['xcrun', 'xcodebuild', 'vm_stat', 'sysctl', 'open'])
    writeFileSync(join(paths.bin, tool), appleCommand(directory), { mode: 0o755 });
  writeFileSync(join(paths.evidence, 'simulator-owner.json'), JSON.stringify(owner));
  writeFileSync(join(directory, 'products.xctestrun'), 'synthetic products');
  const clock = join(directory, 'clock.cjs');
  writeFileSync(
    clock,
    `const wait = globalThis.setTimeout;
globalThis.setTimeout = Object.assign((run, ms, ...rest) => wait(run, ms === 480000 ? 4000 : ms, ...rest), wait);`,
  );
  const { run } = steps().find((step) => step.run?.includes(command));
  const env = {
    ...process.env,
    PATH: paths.bin + ':' + process.env.PATH,
    NODE_OPTIONS: '--require ' + JSON.stringify(clock),
    PROFILE: profile,
    COHORT: 'questions',
    TEST_RUN: join(directory, 'products.xctestrun'),
    DEVELOPER_DIR: '/Applications/Xcode_27.2.app/Contents/Developer',
    GITHUB_ACTIONS: 'true',
    OROT_JOB_STARTED_AT_MS: String(Date.now() - 300_000),
    OROT_JOB_STAGES: join(paths.evidence, 'stages.jsonl'),
  };
  const shell = (script, extra) =>
    spawnSync('/bin/bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', script], {
      encoding: 'utf8',
      timeout: 40_000,
      killSignal: 'SIGKILL',
      env: { ...env, ...extra },
    });
  const outcome = shell(run.replaceAll('artifacts/', directory + '/artifacts/'));
  const reportStep = workflow('.github/actions/ios-unfinished-evidence/action.yml').runs.steps[0];
  const report = shell(reportStep.run, {
    EVIDENCE_DIRECTORY: paths.evidence,
    GITHUB_STEP_SUMMARY: join(directory, 'summary.md'),
  });
  return { ...paths, outcome, report };
}

describe('app preparation that never finishes', () => {
  for (const kind of Object.keys(lists))
    test(`a ${kind} job fails once, names the stall and starts no planned test`, () => {
      const { directory, evidence, outcome, report } = runPreparation(kind);
      try {
        assert.ok(outcome.status > 0, `${outcome.status} ${outcome.signal} ${outcome.stderr}`);
        const stages = readStages(join(evidence, 'stages.jsonl'));
        assert.deepEqual(
          stages
            .filter(({ stage }) => stage === 'app-preparation')
            .map(({ event, outcome: result, status }) => [event, result, status]),
          [
            ['started', undefined, undefined],
            ['stopping', 'stalled', undefined],
            ['finished', 'stalled', 124],
          ],
        );
        // One start of Xcode: the stall is neither retried nor followed by a planned test.
        const calls = readFileSync(join(directory, 'calls'), 'utf8').split('\n');
        assert.equal(calls.filter((call) => call === 'xcodebuild').length, 1);
        assert.equal(existsSync(join(evidence, 'results/results.json')), false);

        assert.equal(report.status, 0, report.stderr);
        const annotation = /^::error title=Stalled in app-preparation::(.+)$/m.exec(
          report.stdout,
        )?.[1];
        assert.match(annotation, /did not finish within 480 s/);
        assert.match(annotation, /not a failed assertion/);
        assert.ok(annotation.includes(hostConnectionTest + ' was running'), annotation);
        assert.ok(readFileSync(join(directory, 'summary.md'), 'utf8').includes(annotation));
        const times = JSON.parse(readFileSync(join(evidence, 'stage-times.json'), 'utf8'));
        assert.equal(times.deadline.stage, 'app-preparation');
        // A cohort writes the same case to two logs. In none of them is it a failed test.
        assert.deepEqual(new Set(times.tests.map(({ result }) => result)), new Set(['stopped']));
      } finally {
        // A stage that was not stopped would leave its synthetic Xcode behind.
        spawnSync('pkill', ['-KILL', '-f', directory]);
        rmSync(directory, { recursive: true, force: true });
      }
    });
});

test('the limit is above every measured healthy preparation and far below the job deadline', () => {
  assert.deepEqual(stageLimitSeconds, { 'app-preparation': 480 });
  // The slowest preparation of a passing job took 355 seconds from start to end.
  assert.ok(stageLimitSeconds['app-preparation'] >= 355 * 1.3);
  assert.ok(stageLimitSeconds['app-preparation'] < stageDeadlineSeconds['app-preparation']);
});

test('a case that failed before the stall keeps its failure', () => {
  const start = 1_800_000_000_000;
  const stages = (seconds) => [
    {
      stage: 'app-preparation',
      outcome: 'stalled',
      startedAt: start,
      stopAfterSeconds: 480,
      seconds: 500,
    },
    { stage: 'test-invocation', outcome: 'failed', startedAt: start + 20_000, seconds },
  ];
  const tests = [{ name: 'Host testConnects', result: 'failed', seconds: 3 }];
  assert.equal(markStalledCase({ stages: stages(60), tests })[0].result, 'failed');
  assert.equal(markStalledCase({ stages: stages(465), tests })[0].result, 'stopped');
});
