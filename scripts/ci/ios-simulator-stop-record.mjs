// Keep a recorded Simulator stop readable for the stage runner and the cohort report of the same job.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Stage outcome of such a job, so its report does not show the stage as failed tests. */
export const simulatorStoppedOutcome = 'simulator-stopped';

/** Only these stages start tests. The failure of another stage, such as cleanup, is always its own. */
const testStages = ['app-preparation', 'speech-assets', 'tests', 'first-group-tests'];

const simulatorStopPath = (env) =>
  env.OROT_JOB_STAGES ? join(dirname(env.OROT_JOB_STAGES), 'simulator-stop.json') : null;

/** Keep the stop for the later processes of this job. Outside a hosted job there is no place for it. */
export function writeSimulatorStop(stop, env = process.env) {
  const path = simulatorStopPath(env);
  if (path)
    writeFileSync(
      path,
      JSON.stringify({ ...stop, stageRun: env.OROT_JOB_STAGE_RUN ?? null }) + '\n',
    );
}

/** Return the stop that the current stage run recorded, or null. A record of another run explains nothing here. */
export function readSimulatorStop(env = process.env) {
  const path = simulatorStopPath(env);
  const run = env.OROT_JOB_STAGE_RUN;
  if (!path || !run) return null;
  let stop;
  try {
    stop = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // Missing or interrupted diagnostic writes must never replace the original test failure.
    return null;
  }
  if (typeof stop?.stageRun !== 'string' || typeof stop.message !== 'string') return null;
  // A stage inside this one, such as app preparation in a cohort, extends its identity.
  return stop.stageRun === run || stop.stageRun.startsWith(run + '/') ? stop : null;
}

/** Forget the stop before the next task of the same stage starts, so it cannot explain that task's failure. */
export function clearSimulatorStop(env = process.env) {
  const path = simulatorStopPath(env);
  if (path) rmSync(path, { force: true });
}

/** Return the outcome of a stage whose command ended with a failure by itself. */
export const failedStageOutcome = (stage, env) =>
  testStages.includes(stage) && endedBySimulatorStop(readSimulatorStop(env))
    ? simulatorStoppedOutcome
    : 'failed';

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
