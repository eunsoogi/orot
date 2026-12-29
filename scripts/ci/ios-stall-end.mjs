// Work that a stalled stage does before its step ends. In hosted run 51798831098 the Simulator went on using
// every processor after the stop, the evidence upload in the next step reached the job limit, and the stall
// was named only in that unfinished step, so the job showed no reason.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readStages } from './ios-job-stages.mjs';
import { writeStageReport } from './ios-stage-report.mjs';

/** Longest wait for the shutdown. It goes on without this step, so a slow answer must not cost the evidence. */
export const shutdownWaitMs = 20_000;

export const lastOutcome = (path) => readStages(path).at(-1)?.outcome;

/** Shut down only the Simulator that this job recorded as its own. The cleanup step still deletes it. */
async function shutDownOwnedSimulator(directory) {
  const path = join(directory, 'simulator-owner.json');
  if (!existsSync(path)) return 'no Simulator';
  const { udid } = JSON.parse(readFileSync(path, 'utf8'));
  // `simctl` also takes "all", "booted" and device names, which reach Simulators of other work.
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(udid ?? ''))
    return 'no exact Simulator identifier';
  const command = spawn('xcrun', ['simctl', 'shutdown', udid], { stdio: 'ignore', detached: true });
  const outcome = await Promise.race([
    once(command, 'exit').then(([status, signal]) => `status ${status ?? signal}`),
    delay(shutdownWaitMs, 'still running', { ref: false }),
  ]);
  command.unref();
  return outcome;
}

/** Nothing here may replace the failing status of the stalled stage. */
export async function endStall(directory) {
  const startedAt = Date.now();
  const shutdown = shutDownOwnedSimulator(directory).catch((error) => error.message);
  try {
    // Only app preparation has a stall limit, and no later command has written a log yet.
    writeStageReport(directory, ['ui-preparation.log']);
  } catch (error) {
    console.error(error);
  }
  console.log(`IOS_STALL_SHUTDOWN outcome=${await shutdown} elapsed_ms=${Date.now() - startedAt}`);
}
