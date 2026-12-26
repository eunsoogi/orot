// Keep a recorded Simulator stop readable for the stage runner and the cohort report of the same job.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Stage outcome of such a job, so its report does not show the stage as failed tests. */
export const simulatorStoppedOutcome = 'simulator-stopped';

const simulatorStopPath = (env) =>
  env.OROT_JOB_STAGES ? join(dirname(env.OROT_JOB_STAGES), 'simulator-stop.json') : null;

/** Keep the stop for the later processes of this job. Outside a hosted job there is no place for it. */
export function writeSimulatorStop(stop, env = process.env) {
  const path = simulatorStopPath(env);
  if (path) writeFileSync(path, JSON.stringify(stop) + '\n');
}

/** Return the stop that this job recorded, or null. */
export function readSimulatorStop(env = process.env) {
  const path = simulatorStopPath(env);
  return path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

/** Tell whether the stop alone ended the job. A test that failed before it stays the reason. */
export const endedBySimulatorStop = (stop) => Boolean(stop && !stop.earlierFailure);

/** Give a cohort task the stop as its reason and drop Xcode's placeholder for a case that never ran. */
export function nameSimulatorStop(error, stop) {
  if (!endedBySimulatorStop(stop)) return error;
  const named = new Error(stop.message, { cause: error });
  if (Array.isArray(error?.observations))
    named.observations = error.observations.filter(({ result }) => result === 'Passed');
  return named;
}
