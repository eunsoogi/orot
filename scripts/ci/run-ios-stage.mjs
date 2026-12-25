// Run one hosted iOS stage inside the job limit. Workflows start it with `exec`, because the runner
// signals only the step's main process and a shell would keep a cancellation from reaching this command.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { recordStage, remainingStageMs, stageStopGraceMs } from './ios-job-stages.mjs';
import { readProcessSnapshot } from './ios-test-owned-process-supervisor.mjs';

/** Same status as `timeout(1)`, so a stopped stage never looks like a test result. */
export const timedOutStatus = 124;

/**
 * Follow every process below the stage command. `fail-on-warning.mjs` starts `xcodebuild` in another
 * process group and a build service can outlive its parent, so neither a group signal nor the current
 * parent finds them all. The start time keeps a reused process number from being signalled.
 */
function processFamily(root) {
  const known = new Map();
  let last = [root];
  return () => {
    let rows;
    try {
      rows = readProcessSnapshot().filter((row) => !row.state.startsWith('Z'));
    } catch (error) {
      // A busy host can fail to list its processes once; the stop must still go on.
      console.error(error);
      return last;
    }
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
    if (!remaining().length) return;
    await delay(200);
  }
  // A process can start another one while it is being ended, so look again until none is left.
  for (let attempt = 0; attempt < 10; attempt++) {
    const left = remaining();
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
  console.error(`IOS_JOB_STAGE processes still running: ${remaining().join(' ')}`);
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
  const stop = (outcome, status, graceMs) => {
    if (stopped) return;
    stopped = { outcome, status };
    // On a stalled host the timer itself fires late, so the record keeps when the stop really began.
    recordStage({ stage, event: 'stopping', outcome, startedAt, at: Date.now() }, env);
    const deadline = Date.now() + graceMs;
    // Look before the interrupt: afterwards a tool may already have lost the parent that leads to it.
    livingFamily();
    signalGroup('SIGINT');
    ended = endFamily(livingFamily, deadline);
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
  process.exitCode = await runStage(stage, command);
}
