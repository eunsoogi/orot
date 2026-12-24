import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { readStages, stageDeadlineSeconds } from '../ios-job-stages.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

// The fake tool starts a service in another process group, as Xcode's build service does. `ignore`
// never reacts to the interrupt; `save` needs a moment to write its log and keeps printing meanwhile.
const fakeXcodebuild = `
const { spawn } = require('node:child_process');
const { appendFileSync, writeFileSync } = require('node:fs');
const directory = process.env.CASE_DIRECTORY;
const service = spawn(process.execPath, ['-e', 'process.on("SIGINT", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
process.on('SIGINT', () => {
  appendFileSync(directory + '/interrupted', 'x');
  if (process.env.CASE_MODE === 'ignore') return;
  setTimeout(() => {
    console.log('last line of the build log');
    writeFileSync(directory + '/activity.log', 'saved');
    process.exit(0);
  }, 700);
});
writeFileSync(directory + '/pids', process.pid + ' ' + service.pid);
setInterval(() => {}, 1000);
`;

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
};

/** Run the workflow command with every repository script in place. Only `xcodebuild` is replaced. */
async function stopRealChain(mode, how) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-stage-chain-'));
  const bin = join(directory, 'bin');
  mkdirSync(bin);
  writeFileSync(join(directory, 'fake.cjs'), fakeXcodebuild);
  writeFileSync(
    join(bin, 'xcodebuild'),
    `#!/bin/bash\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(directory, 'fake.cjs'))}\n`,
    { mode: 0o755 },
  );
  const step = workflow('.github/actions/ios-test-products-build/action.yml').runs.steps.find(
    (candidate) => candidate.run?.includes('build-ios-tests.mjs'),
  );
  const pidFile = join(directory, 'pids');
  const environment = {
    ...process.env,
    PATH: bin + ':' + process.env.PATH,
    PROFILE: 'core',
    CASE_DIRECTORY: directory,
    CASE_MODE: mode,
    OROT_JOB_STAGES: join(directory, 'stages.jsonl'),
    OROT_JOB_STARTED_AT_MS: String(
      Date.now() - stageDeadlineSeconds.compile * 1000 + (how === 'timeout' ? 6_000 : 600_000),
    ),
  };
  delete environment.GITHUB_ACTIONS;
  const command = step.run.replaceAll('artifacts/', directory + '/artifacts/');
  const child = spawn(
    '/bin/bash',
    ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', command],
    { stdio: 'ignore', env: environment },
  );
  const exit = new Promise((accept) => child.once('exit', accept));
  let pids = [];
  try {
    for (let attempt = 0; attempt < 200 && !existsSync(pidFile); attempt++) await delay(25);
    assert.ok(existsSync(pidFile), 'The fake xcodebuild did not start');
    await delay(100);
    pids = readFileSync(pidFile, 'utf8').split(' ').map(Number);
    if (how === 'cancel') child.kill('SIGINT');
    const status = await Promise.race([exit, delay(25_000, 'still-running', { ref: false })]);
    const finishedAt = Date.now();
    const records = readStages(environment.OROT_JOB_STAGES);
    return {
      status,
      left: pids.filter(alive),
      interrupted: existsSync(join(directory, 'interrupted')),
      saved: existsSync(join(directory, 'activity.log')),
      log: readFileSync(join(directory, 'artifacts/ios-focus/build.log'), 'utf8'),
      outcome: records.at(-1).outcome,
      waitedMs: finishedAt - records.find((record) => record.event === 'stopping').at,
    };
  } finally {
    for (const pid of [child.pid, ...pids]) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    rmSync(directory, { recursive: true, force: true });
  }
}

// Each case mostly waits, so they run together.
describe('a stopped compile through the real chain', { concurrency: true }, () => {
  test('ends an xcodebuild that ignores the interrupt, and its service, after the grace period', async () => {
    const result = await stopRealChain('ignore', 'timeout');
    assert.deepEqual([result.status, result.outcome], [124, 'timed-out']);
    assert.equal(result.interrupted, true);
    assert.deepEqual(result.left, []);
    assert.ok(result.waitedMs >= 9_500, `waited ${result.waitedMs} ms`);
  });

  test('ends them within the time a cancelled runner allows', async () => {
    const result = await stopRealChain('ignore', 'cancel');
    assert.deepEqual([result.status, result.outcome], [130, 'cancelled']);
    assert.deepEqual(result.left, []);
    assert.ok(result.waitedMs < 7_500, `waited ${result.waitedMs} ms`);
  });

  test('lets xcodebuild save its log and keeps its last output', async () => {
    const result = await stopRealChain('save', 'timeout');
    assert.deepEqual([result.status, result.outcome], [124, 'timed-out']);
    assert.equal(result.saved, true);
    assert.match(result.log, /last line of the build log/);
    assert.deepEqual(result.left, []);
  });
});
