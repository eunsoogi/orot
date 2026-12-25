// Comparison for #4671 only, not for `main`: does app preparation stall less often when it waits until the
// Simulator has settled after its boot? The wait runs inside the process that starts app preparation, so both
// ways launch the same programs. It reads the record of `ios-process-reader.mjs` and starts nothing itself.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readStages, recordStage } from './ios-job-stages.mjs';
import { readProcessCpu } from './ios-process-reader.mjs';

/**
 * - processors: half of the 3 processors of `xcode-27`. In run 51798831098 all processes together used 1.4 to 1.5
 *   processors in the two quiet lists before the boot and 1.9 to 4.5 in every list from the boot to the stall.
 * - lists: two in a row, about 40 seconds, so that one short pause does not count as settled.
 * - limitSeconds and latestEndSeconds: app preparation may use 480 seconds and a stop needs up to about 100 more.
 *   A wait that ends by second 600 of the job leaves both inside the 20 minutes.
 */
export const settleRule = Object.freeze({
  processors: 1.5,
  lists: 2,
  limitSeconds: 240,
  latestEndSeconds: 600,
});

/** Reruns of one test job use one build. Odd attempts prepare at once as today, even attempts wait first. */
export function settleWay(attempt) {
  if (!/^[1-9]\d*$/.test(attempt ?? '')) throw new Error('The comparison needs the run attempt');
  return Number(attempt) % 2 === 0 ? 'wait' : 'present';
}

/** Processors in use in each list that lies completely after `since`. */
export function processorsInUse(records, since) {
  return records
    .filter(
      ({ at, intervalSeconds }) =>
        intervalSeconds > 0 && Date.parse(at) - intervalSeconds * 1000 >= since,
    )
    .map(({ addedCpuSeconds, intervalSeconds }) => addedCpuSeconds / intervalSeconds);
}

export function hasSettled(records, since, rule = settleRule) {
  const last = processorsInUse(records, since).slice(-rule.lists);
  return last.length === rule.lists && last.every((value) => value <= rule.processors);
}

/** Record the way of this attempt, and wait only in the `wait` way. A wait that reaches its limit goes on. */
export async function settleBeforePreparation(
  directory,
  { env = process.env, rule = settleRule, pollMs = 2_000 } = {},
) {
  const way = settleWay(env.GITHUB_RUN_ATTEMPT);
  const startedAt = Date.now();
  const record = (entry) => recordStage({ stage: 'simulator-settle', startedAt, ...entry }, env);
  let outcome = 'not-used';
  if (way === 'wait') {
    const jobStart = Number(env.OROT_JOB_STARTED_AT_MS);
    if (!Number.isInteger(jobStart) || jobStart <= 0)
      throw new Error('The comparison needs the job start time from host bootstrap');
    const boot = readStages(env.OROT_JOB_STAGES).findLast(
      ({ stage, event }) => stage === 'simulator-boot' && event === 'finished',
    );
    if (!boot) throw new Error('The comparison needs a finished Simulator boot');
    record({ event: 'started', at: startedAt });
    const until = Math.min(
      startedAt + rule.limitSeconds * 1000,
      jobStart + rule.latestEndSeconds * 1000,
    );
    const settled = () => hasSettled(readProcessCpu(directory), boot.at, rule);
    while (!(outcome = settled() ? 'settled' : '') && Date.now() < until)
      await delay(Math.min(pollMs, Math.max(0, until - Date.now())));
    outcome ||= 'limit';
  }
  const at = Date.now();
  record({ event: 'finished', outcome, at });
  const line = `IOS_SETTLE way=${way} outcome=${outcome} elapsed_ms=${at - startedAt}`;
  console.log(line);
  appendFileSync(join(directory, 'settle.log'), line + '\n');
  return outcome;
}
