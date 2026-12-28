// Name a stop at the job deadline as the reason of a failed iOS job, so nobody reads it as a failed assertion.
import { existsSync, readFileSync } from 'node:fs';
import { readStages } from './ios-job-stages.mjs';
import { deadlineStop, readTestTimes, summarizeStages } from './ios-stage-report.mjs';

/** Read the stop of the running job from its stage record and the given XCTest logs. */
export function readDeadlineStop(stagesPath, logs) {
  if (!stagesPath) return null;
  const text = logs.filter(existsSync).map((path) => readFileSync(path, 'utf8'));
  return deadlineStop({
    stages: summarizeStages(readStages(stagesPath)),
    tests: text.flatMap(readTestTimes),
  });
}

/**
 * Give the failed task and its stopped case the deadline as their reason. XCTest reports an interrupted
 * case like any other failure. No result changes, and a case that had finished keeps its own message.
 */
export function nameDeadlineStop(error, stop) {
  if (!stop) return error;
  const named = new Error(stop.message, { cause: error });
  if (Array.isArray(error?.observations))
    named.observations = error.observations.map((item) =>
      item.identifier === stop.test && item.result !== 'Passed'
        ? { ...item, failure: { message: stop.message } }
        : item,
    );
  return named;
}
