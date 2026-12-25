// Turn the stage record and XCTest logs of one hosted job into a short report that names where time went.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStages, stageDeadlineSeconds, stageLimitSeconds } from './ios-job-stages.mjs';

/** The test runner prints this line into the XCTest log when it interrupts the invocation. */
export const deadlineMarker = 'IOS_TEST_TIME_LIMIT';

/**
 * Read original XCTest lines. A started case without a result is the one the job was waiting for.
 * XCTest calls a case that the deadline interrupted failed; it stays `stopped` here.
 */
export function readTestTimes(log) {
  const cases = [];
  const pattern =
    /Test Case '-\[([A-Za-z0-9_.]+ [A-Za-z0-9_]+)\]' (started|passed|failed|skipped)(?: \(([\d.]+) seconds\))?|IOS_TEST_TIME_LIMIT /g;
  const isOpen = ({ result, seconds }) =>
    result === 'unfinished' || (result === 'stopped' && seconds === null);
  for (const [line, name, event, seconds] of log.matchAll(pattern)) {
    if (line.startsWith(deadlineMarker)) {
      for (const item of cases.filter(isOpen)) item.result = 'stopped';
      continue;
    }
    if (event === 'started') {
      cases.push({ name, result: 'unfinished', seconds: null });
      continue;
    }
    const open = cases.findLast((item) => item.name === name && isOpen(item));
    if (!open) continue;
    open.seconds = Number(seconds);
    if (open.result !== 'stopped' || event === 'passed') open.result = event;
  }
  return cases;
}

/** Pair start and finish lines. A stage without a finish line was still running when the job ended. */
export function summarizeStages(entries, now = Date.now()) {
  const stages = [];
  const same = (left, right) => left.stage === right.stage && left.bundle === right.bundle;
  for (const { stage, bundle, event, outcome, startedAt, at } of entries) {
    if (event === 'started') {
      stages.push({ stage, bundle, outcome: 'interrupted', startedAt, seconds: (now - at) / 1000 });
      continue;
    }
    const open = stages.findLast(
      (item) => item.outcome === 'interrupted' && same(item, { stage, bundle }),
    );
    if (event === 'stopping') {
      if (open) open.stopAfterSeconds = (at - startedAt) / 1000;
      continue;
    }
    const finished = { outcome, seconds: (at - startedAt) / 1000 };
    if (open) Object.assign(open, finished);
    else stages.push({ stage, bundle, startedAt, ...finished });
  }
  return stages.sort((left, right) => left.startedAt - right.startedAt);
}

/**
 * A stall interrupts `xcodebuild` from outside, so its log has no marker and XCTest calls the interrupted case
 * failed. An invocation that was still running when the stall was stopped tells it apart from a real failure.
 * Planned tests start only after preparation, so every case in the log belongs to it.
 */
export function markStalledCase({ stages, tests }) {
  const stall = stages.find(({ outcome }) => outcome === 'stalled');
  if (!stall) return tests;
  const stoppedAt = stall.startedAt + (stall.stopAfterSeconds ?? stall.seconds) * 1000;
  const interrupted = stages.some(
    (item) =>
      item.stage === 'test-invocation' &&
      item.startedAt >= stall.startedAt &&
      (item.outcome === 'interrupted' || item.startedAt + item.seconds * 1000 >= stoppedAt),
  );
  return tests.map((item) =>
    interrupted && ['unfinished', 'failed'].includes(item.result)
      ? { ...item, result: 'stopped' }
      : item,
  );
}

/** Return the first stage that a limit ended and the case that was running then, or null. */
export function deadlineStop({ stages, tests }) {
  const stopped = stages.find(({ outcome }) =>
    ['stalled', 'timed-out', 'not-started'].includes(outcome),
  );
  if (!stopped) return null;
  const { stage, bundle, outcome, startedAt } = stopped;
  // An XCTest invocation runs inside the step that a reader sees in the job.
  const step =
    stage === 'test-invocation'
      ? stages.findLast((item) => item.stage !== stage && item.startedAt <= startedAt)?.stage
      : undefined;
  const test = tests.findLast((item) => item.result === 'stopped')?.name.replace(/[. ]/g, '/');
  const place = `${step ? step + ', ' : ''}${stage}${bundle ? ` (${bundle})` : ''}`;
  const state =
    outcome === 'not-started'
      ? 'could not start'
      : `was stopped while ${test ? test + ' was running' : 'no test case was running'}`;
  const stalled = outcome === 'stalled';
  return {
    title: stalled ? `Stalled in ${stage}` : 'Stopped at the job deadline',
    stage,
    ...(step ? { step } : {}),
    ...(bundle ? { bundle } : {}),
    ...(test ? { test } : {}),
    message: stalled
      ? `${place} stalled: it did not finish within ${stageLimitSeconds[stage]} s and ${state}. ` +
        'No planned case has started. This is a stall, not a failed assertion.'
      : `Job deadline reached, ${stageDeadlineSeconds[stage]} s after the job started: ${place} ${state}. ` +
        'The deadline ended this stage, not a failed assertion.',
  };
}

export function stageMarkdown({ stages, tests, deadline }) {
  const seconds = (value) => (value === null ? 'unknown' : value.toFixed(1));
  return [
    '### iOS job times',
    '',
    ...(deadline ? [`**${deadline.message}**`, ''] : []),
    '| Stage or test | Result | Seconds |',
    '| --- | --- | ---: |',
    ...stages.map(
      ({ stage, bundle, outcome, seconds: value }) =>
        `| ${stage}${bundle ? ` (${bundle})` : ''} | ${outcome} | ${seconds(value)} |`,
    ),
    ...tests.map(
      ({ name, result, seconds: value }) => `| ${name} | ${result} | ${seconds(value)} |`,
    ),
    '',
  ].join('\n');
}

/** Logs of the commands that can run an XCTest case in one job. */
export const stageTestLogs = ['ui-preparation.log', 'speech-assets.log', 'tests.log'];

export function writeStageReport(directory, logs, env = process.env) {
  const output = resolve(directory, 'stage-times.json');
  const times = {
    stages: summarizeStages(readStages(resolve(directory, 'stages.jsonl'))),
    tests: logs
      .map((name) => resolve(directory, name))
      .filter(existsSync)
      .flatMap((path) => readTestTimes(readFileSync(path, 'utf8'))),
  };
  times.tests = markStalledCase(times);
  const report = { ...times, deadline: deadlineStop(times) };
  // The report runs again after cleanup, and one stop needs only one annotation.
  const known = existsSync(output) && JSON.parse(readFileSync(output, 'utf8')).deadline;
  if (report.deadline && !known)
    console.log(`::error title=${report.deadline.title}::${report.deadline.message}`);
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  const markdown = stageMarkdown(report);
  console.log(markdown);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, markdown);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, ...logs] = process.argv.slice(2);
  if (!directory) throw new Error('Usage: ios-stage-report.mjs <evidence-directory> [log-name...]');
  writeStageReport(directory, logs);
}
