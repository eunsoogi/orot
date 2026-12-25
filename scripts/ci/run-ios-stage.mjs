// Run one hosted iOS stage inside the job limit. Workflows start it with `exec`, because the runner
// signals only the step's main process and a shell would keep a cancellation from reaching this command.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  recordStage,
  remainingStageMs,
  stageLimitSeconds,
  stageStopGraceMs,
} from './ios-job-stages.mjs';
import { settleBeforePreparation } from './ios-settle.mjs';
import { endStall, lastOutcome } from './ios-stall-end.mjs';
import { readProcessSnapshotAsync } from './ios-test-owned-process-supervisor.mjs';

/** Same status as `timeout(1)`, so a stopped stage never looks like a test result. */
export const timedOutStatus = 124;

/**
 * Longest wait for one process list. On a stalled hosted Mac a command took minutes to answer, and even a
 * killed one took minutes to disappear, so no part of a stop may depend on another process ending.
 */
const processListMs = 1_000;
/** Time for the killed command to be reaped before the stage ends without it. */
const reapMs = 2_000;
/** A stall ends long before the job limit, so `xcodebuild` gets the time it needs to save its result bundle. */
const stallGraceMs = 45_000;
const within = (promise, ms, late) =>
  Promise.race([promise, delay(ms, undefined, { ref: false }).then(() => late)]);

/**
 * Follow every process below the stage command. `fail-on-warning.mjs` starts `xcodebuild` in another
 * process group and a build service can outlive its parent, so neither a group signal nor the current
 * parent finds them all. The start time keeps a reused process number from being signalled.
 */
function processFamily(root) {
  const known = new Map();
  let last = [root];
  return async () => {
    // A busy host can fail to list its processes, or never answer; the stop must still go on.
    const snapshot = await within(
      readProcessSnapshotAsync().catch((error) => void console.error(error)),
      processListMs,
    );
    if (!snapshot) return last;
    const rows = snapshot.filter((row) => !row.state.startsWith('Z'));
    const belongs = known.size
      ? (row) => known.get(row.pid) === row.identity
      : (row) => row.pid === root;
    const alive = new Set(rows.filter(belongs));
    const parents = new Set([...alive].map((row) => row.pid));
    for (let size = -1; size !== alive.size;) {
      size = alive.size;
      for (const row of rows) {
        if (!parents.has(row.parent)) continue;
        alive.add(row);
        parents.add(row.pid);
      }
    }
    for (const row of alive) known.set(row.pid, row.identity);
    last = [...alive].map((row) => row.pid);
    return last;
  };
}

/** Let the interrupted processes finish until the deadline, then end those that are left. */
async function endFamily(remaining, deadline) {
  while (Date.now() < deadline) {
    if (!(await remaining()).length) return;
    await delay(200);
  }
  // A process can start another one while it is being ended, so look again until none is left.
  const killUntil = Date.now() + 3_000;
  while (Date.now() < killUntil) {
    const left = await remaining();
    if (!left.length) return;
    for (const pid of left) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    await delay(50);
  }
  console.error(`IOS_JOB_STAGE processes still running: ${(await remaining()).join(' ')}`);
}

/**
 * Resolve with an exit status. A timeout or cancellation is never zero, even if the command itself exits cleanly.
 * SIGINT comes first because `xcodebuild` saves its result bundle only on that signal.
 */
export async function runStage(
  stage,
  command,
  {
    env = process.env,
    stopGraceMs = stageStopGraceMs[stage] ?? 10_000,
    cancelGraceMs = 2_000,
    events = process,
  } = {},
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
  const livingFamily = processFamily(child.pid);
  const signalGroup = (signal) => {
    try {
      if (child.pid) process.kill(-child.pid, signal);
    } catch (error) {
      // EPERM is how macOS reports a group whose remaining members have already exited.
      if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
    }
  };
  let stopped;
  let ended;
  let abandon;
  const abandoned = new Promise((accept) => (abandon = accept));
  const stop = (outcome, status, graceMs) => {
    if (stopped) return;
    stopped = { outcome, status };
    // On a stalled host the timer itself fires late, so the record keeps when the stop really began.
    recordStage({ stage, event: 'stopping', outcome, startedAt, at: Date.now() }, env);
    ended = (async () => {
      // Look before the interrupt: afterwards a tool may already have lost the parent that leads to it.
      await livingFamily();
      signalGroup('SIGINT');
      await endFamily(livingFamily, Date.now() + graceMs);
    })();
    ended.then(() => delay(reapMs, undefined, { ref: false })).then(abandon, abandon);
  };
  const cancel = (signal) => stop('cancelled', 128 + constants.signals[signal], cancelGraceMs);
  events.on('SIGINT', cancel);
  events.on('SIGTERM', cancel);
  const limit = (stageLimitSeconds[stage] ?? Infinity) * 1000;
  let timer;
  if (remaining !== null && limit < remaining) {
    // The interrupted command must still be gone when the job deadline of this stage comes.
    const graceMs = Math.min(stallGraceMs, Math.max(stopGraceMs, remaining - limit));
    timer = setTimeout(() => stop('stalled', timedOutStatus, graceMs), limit);
  } else if (remaining !== null)
    timer = setTimeout(() => stop('timed-out', timedOutStatus, stopGraceMs), remaining);
  try {
    const exited = new Promise((accept, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) =>
        accept(signal ? 128 + constants.signals[signal] : (code ?? 1)),
      );
    });
    const status = await Promise.race([exited, abandoned]);
    if (stopped) {
      // The first process can exit before the tools it started; none may outlive a stopped stage.
      await ended;
      return finish(stopped.outcome, stopped.status);
    }
    return finish(status === 0 ? 'completed' : 'failed', status);
  } catch (error) {
    finish('failed', 1);
    throw error;
  } finally {
    clearTimeout(timer);
    events.removeListener('SIGINT', cancel);
    events.removeListener('SIGTERM', cancel);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [stage, separator, ...command] = process.argv.slice(2);
  if (separator !== '--' || !command.length)
    throw new Error('Usage: run-ios-stage.mjs <stage> -- <command> [args...]');
  // Comparison of #4671, not for main. The wait ends before the clock of the stage starts.
  if (stage === 'app-preparation' && process.env.OROT_SETTLE_COMPARISON === 'on')
    await settleBeforePreparation(dirname(process.env.OROT_JOB_STAGES));
  process.exitCode = await runStage(stage, command);
  if (process.env.OROT_JOB_STAGES && lastOutcome(process.env.OROT_JOB_STAGES) === 'stalled')
    await endStall(dirname(process.env.OROT_JOB_STAGES));
  // A killed process that the host has not reaped would otherwise keep this one alive.
  setTimeout(() => process.exit(), 1_000).unref();
}
