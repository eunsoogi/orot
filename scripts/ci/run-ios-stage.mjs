// Run one hosted iOS stage inside the job limit. Workflows start it with `exec`, because the runner
// signals only the step's main process and a shell would keep a cancellation from reaching this command.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordStage, remainingStageMs } from './ios-job-stages.mjs';

/** Same status as `timeout(1)`, so a stopped stage never looks like a test result. */
export const timedOutStatus = 124;

/**
 * Resolve with an exit status. A timeout or cancellation is never zero, even if the command itself exits cleanly.
 * SIGINT comes first because `xcodebuild` saves its result bundle only on that signal.
 */
export async function runStage(
  stage,
  command,
  { env = process.env, stopGraceMs = 10_000, cancelGraceMs = 2_000, events = process } = {},
) {
  const remaining = remainingStageMs(stage, env);
  if (remaining === null && env.GITHUB_ACTIONS === 'true')
    throw new Error('Hosted iOS stages require the job start time from host bootstrap');
  const startedAt = Date.now();
  const finish = (outcome, status) => {
    const at = Date.now();
    recordStage({ stage, event: 'finished', outcome, status, startedAt, at }, env);
    console.log(`IOS_JOB_STAGE stage=${stage} outcome=${outcome} elapsed_ms=${at - startedAt}`);
    return status;
  };
  if (remaining !== null && remaining <= 0) return finish('not-started', timedOutStatus);
  recordStage({ stage, event: 'started', startedAt, at: startedAt }, env);

  // Its own process group lets one signal reach the shell, its logger and the Apple tool together.
  const child = spawn(command[0], command.slice(1), { stdio: 'inherit', detached: true, env });
  const signalGroup = (signal) => {
    try {
      if (child.pid) process.kill(-child.pid, signal);
    } catch (error) {
      // EPERM is how macOS reports a group whose remaining members have already exited.
      if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
    }
  };
  let stopped;
  let killTimer;
  const stop = (outcome, status, graceMs) => {
    if (stopped) return;
    stopped = { outcome, status };
    // On a stalled host the timer itself fires late, so the record keeps when the stop really began.
    recordStage({ stage, event: 'stopping', outcome, startedAt, at: Date.now() }, env);
    signalGroup('SIGINT');
    killTimer = setTimeout(() => signalGroup('SIGKILL'), graceMs);
  };
  const cancel = (signal) => stop('cancelled', 128 + constants.signals[signal], cancelGraceMs);
  events.on('SIGINT', cancel);
  events.on('SIGTERM', cancel);
  const timer =
    remaining === null
      ? undefined
      : setTimeout(() => stop('timed-out', timedOutStatus, stopGraceMs), remaining);
  try {
    const status = await new Promise((accept, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) =>
        accept(signal ? 128 + constants.signals[signal] : (code ?? 1)),
      );
    });
    // The group leader can exit before the tools it started; none may outlive a stopped stage.
    if (stopped) signalGroup('SIGKILL');
    if (stopped) return finish(stopped.outcome, stopped.status);
    return finish(status === 0 ? 'completed' : 'failed', status);
  } catch (error) {
    finish('failed', 1);
    throw error;
  } finally {
    clearTimeout(timer);
    clearTimeout(killTimer);
    events.removeListener('SIGINT', cancel);
    events.removeListener('SIGTERM', cancel);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [stage, separator, ...command] = process.argv.slice(2);
  if (separator !== '--' || !command.length)
    throw new Error('Usage: run-ios-stage.mjs <stage> -- <command> [args...]');
  process.exitCode = await runStage(stage, command);
}
