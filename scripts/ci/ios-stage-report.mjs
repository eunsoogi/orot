// Turn the stage record and XCTest logs of one hosted job into a short report that names where time went.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStages } from './ios-job-stages.mjs';

/** Read original XCTest lines. A started case without a result is the one the job was waiting for. */
export function readTestTimes(log) {
  const cases = [];
  const pattern =
    /Test Case '-\[([A-Za-z0-9_.]+ [A-Za-z0-9_]+)\]' (started|passed|failed|skipped)(?: \(([\d.]+) seconds\))?/g;
  for (const [, name, event, seconds] of log.matchAll(pattern)) {
    if (event === 'started') {
      cases.push({ name, result: 'unfinished', seconds: null });
      continue;
    }
    const open = cases.findLast((item) => item.name === name && item.result === 'unfinished');
    if (open) Object.assign(open, { result: event, seconds: Number(seconds) });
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

export function stageMarkdown({ stages, tests }) {
  const seconds = (value) => (value === null ? 'unknown' : value.toFixed(1));
  return [
    '### iOS job times',
    '',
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, ...logs] = process.argv.slice(2);
  if (!directory) throw new Error('Usage: ios-stage-report.mjs <evidence-directory> [log-name...]');
  const report = {
    stages: summarizeStages(readStages(resolve(directory, 'stages.jsonl'))),
    tests: logs
      .map((name) => resolve(directory, name))
      .filter(existsSync)
      .flatMap((path) => readTestTimes(readFileSync(path, 'utf8'))),
  };
  writeFileSync(resolve(directory, 'stage-times.json'), JSON.stringify(report, null, 2) + '\n');
  const markdown = stageMarkdown(report);
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
}
