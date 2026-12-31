import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { recordStage, remainingStageMs } from './ios-job-stages.mjs';
import { deadlineMarker } from './ios-stage-report.mjs';
import { timedOutStatus } from './run-ios-stage.mjs';

// Xcode 27 waited 30 seconds for an unresponsive test process before it saved the interrupted bundle.
const resultBundleGraceMs = 45_000;

/**
 * Run one XCTest invocation, but end it while the job can still collect and upload its evidence.
 * XCTest's own time allowances stay off: this limits the job, not how long one case may take.
 * SIGINT keeps finished cases and marks the running one as cancelled; SIGTERM would lose the bundle.
 */
export async function runLimitedTestInvocation(
  program,
  args,
  options,
  { results, env = process.env, graceMs = resultBundleGraceMs } = {},
) {
  const entry = { stage: 'test-invocation', bundle: basename(results) };
  const firstGroup = env.OROT_JOB_TESTS_STAGE === 'first-group-tests';
  const remaining = remainingStageMs(firstGroup ? 'first-group-invocation' : entry.stage, env);
  const startedAt = Date.now();
  if (remaining !== null && remaining <= 0) {
    recordStage(
      { ...entry, event: 'finished', outcome: 'not-started', startedAt, at: startedAt },
      env,
    );
    throw new Error('No job time is left to start this iOS test invocation');
  }
  recordStage({ ...entry, event: 'started', startedAt, at: startedAt }, env);
  const child = spawn(program, args, options);
  let timedOut = false;
  let killTimer;
  const timer =
    remaining === null
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          recordStage({ ...entry, event: 'stopping', startedAt, at: Date.now() }, env);
          console.error(`${deadlineMarker} stopping the unfinished test before the job limit`);
          child.kill('SIGINT');
          killTimer = setTimeout(() => child.kill('SIGKILL'), graceMs);
        }, remaining);
  let status = 1;
  try {
    const exit = await new Promise((resolveStatus, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolveStatus(signal ? 1 : (code ?? 1)));
    });
    // A stopped invocation did not finish its cases, so its own exit status cannot make it pass.
    status = timedOut ? timedOutStatus : exit;
    return status;
  } finally {
    clearTimeout(timer);
    clearTimeout(killTimer);
    const outcome = timedOut ? 'timed-out' : status === 0 ? 'completed' : 'failed';
    recordStage({ ...entry, event: 'finished', outcome, status, startedAt, at: Date.now() }, env);
  }
}
