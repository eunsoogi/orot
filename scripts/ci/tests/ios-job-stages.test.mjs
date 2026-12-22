import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  beginJob,
  checkoutStartedAt,
  markStage,
  minimumStageMs,
  readStages,
  recordStage,
  remainingStageMs,
} from '../ios-job-stages.mjs';
import { runLimitedTestInvocation } from '../ios-test-time-limit.mjs';
import { readTestTimes, stageMarkdown, summarizeStages } from '../ios-stage-report.mjs';
import { runStage } from '../run-ios-stage.mjs';

const start = 1_800_000_000_000;

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-job-stages-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('stage time comes from the job start, and only evidence stages keep a minimum', () => {
  const env = { OROT_JOB_STARTED_AT_MS: String(start) };
  assert.equal(remainingStageMs('test-invocation', env, start + 1_000_000), 20_000);
  assert.equal(remainingStageMs('test-invocation', env, start + 1_030_000), -10_000);
  assert.equal(remainingStageMs('simulator-cleanup', env, start + 1_300_000), minimumStageMs);
  assert.equal(remainingStageMs('tests', {}, start), null);
  assert.throws(() => remainingStageMs('unknown', env), /Unknown iOS job stage/);
  for (const value of ['0', 'now', '-1', '1800000000'])
    assert.throws(() => remainingStageMs('tests', { OROT_JOB_STARTED_AT_MS: value }), /Invalid/);
});

test('host bootstrap records checkout and hands the clock to later steps', (t) => {
  const directory = temporary(t);
  mkdirSync(join(directory, '.git'));
  const environment = join(directory, 'github-env');
  const now = Date.now() + 5_000;
  beginJob(directory, { env: { GITHUB_ENV: environment }, now, repository: directory });
  const stages = join(directory, 'stages.jsonl');
  const [checkout] = readStages(stages);
  assert.equal(checkout.stage, 'checkout');
  assert.ok(checkout.at - checkout.startedAt >= 4_000);
  assert.equal(
    readFileSync(environment, 'utf8'),
    `OROT_JOB_STARTED_AT_MS=${checkout.startedAt}\nOROT_JOB_STAGES=${stages}\n`,
  );
  markStage('setup', { OROT_JOB_STAGES: stages }, now + 7_000);
  const setup = readStages(stages)[1];
  assert.deepEqual([setup.stage, setup.at - setup.startedAt], ['setup', 7_000]);
  // An old or missing checkout must not use up the whole allowance of a reused host.
  assert.equal(checkoutStartedAt(directory, now + 3_600_000), now + 3_600_000);
  assert.equal(checkoutStartedAt(join(directory, 'missing'), now), now);
});

test('a stage keeps its own exit status, but no time or a missing clock never passes', async (t) => {
  const stages = join(temporary(t), 'stages.jsonl');
  const env = { ...process.env, OROT_JOB_STAGES: stages, GITHUB_ACTIONS: 'true' };
  const script = (code) => [process.execPath, '-e', `process.exit(${code})`];
  const running = { ...env, OROT_JOB_STARTED_AT_MS: String(Date.now()) };
  assert.equal(await runStage('compile', script(0), { env: running }), 0);
  assert.equal(await runStage('compile', script(65), { env: running }), 65);
  const late = { ...env, OROT_JOB_STARTED_AT_MS: String(Date.now() - 1_190_000) };
  assert.equal(await runStage('compile', script(0), { env: late }), 124);
  await assert.rejects(
    runStage('compile', script(0), { env: { ...env, OROT_JOB_STARTED_AT_MS: '' } }),
    /job start time/,
  );
  assert.deepEqual(
    readStages(stages).flatMap(({ outcome }) => outcome ?? []),
    ['completed', 'failed', 'not-started'],
  );
});

test('a test process that ignores the interrupt is killed and still counts as a timeout', async (t) => {
  const directory = temporary(t);
  const env = {
    ...process.env,
    OROT_JOB_STAGES: join(directory, 'stages.jsonl'),
    OROT_JOB_STARTED_AT_MS: String(Date.now() - 1_020_000 + 1_000),
  };
  const options = { stdio: 'ignore', env };
  const limits = { results: join(directory, 'results.xcresult'), env, graceMs: 200 };
  const program = 'process.on("SIGINT", () => {}); setInterval(() => {}, 1000)';
  assert.equal(
    await runLimitedTestInvocation(process.execPath, ['-e', program], options, limits),
    124,
  );
  await assert.rejects(
    runLimitedTestInvocation(process.execPath, ['-e', ''], options, limits),
    /No job time is left/,
  );
  assert.deepEqual(
    readStages(env.OROT_JOB_STAGES).flatMap(({ outcome }) => outcome ?? []),
    ['timed-out', 'not-started'],
  );
});

test('the report names the interrupted stage and the case that never finished', (t) => {
  const env = { OROT_JOB_STAGES: join(temporary(t), 'stages.jsonl') };
  const entry = (stage, event, startedAt, at, rest) =>
    recordStage({ stage, event, startedAt, at, ...rest }, env);
  entry('simulator-boot', 'started', start, start);
  entry('simulator-boot', 'finished', start, start + 94_000, { outcome: 'completed' });
  entry('tests', 'started', start + 95_000, start + 95_000);
  for (const bundle of ['01.xcresult', '02.xcresult'])
    entry('test-invocation', 'started', start + 96_000, start + 96_000, { bundle });
  entry('test-invocation', 'finished', start + 96_000, start + 99_000, {
    bundle: '01.xcresult',
    outcome: 'completed',
  });
  entry('test-invocation', 'stopping', start + 96_000, start + 190_000, { bundle: '02.xcresult' });
  const stages = summarizeStages(readStages(env.OROT_JOB_STAGES), start + 195_000);
  assert.deepEqual(
    stages.map(({ stage, bundle, outcome, seconds }) => [stage, bundle, outcome, seconds]),
    [
      ['simulator-boot', undefined, 'completed', 94],
      ['tests', undefined, 'interrupted', 100],
      ['test-invocation', '01.xcresult', 'completed', 3],
      ['test-invocation', '02.xcresult', 'interrupted', 99],
    ],
  );
  assert.equal(stages.at(-1).stopAfterSeconds, 94);
  const tests = readTestTimes(
    [
      "Test Case '-[OrotIntegrationTests.First testPasses]' started.",
      "Test Case '-[OrotIntegrationTests.First testPasses]' passed (1.751 seconds).",
      "Test Case '-[OrotUITests.Second testNeverFinishes]' started.",
    ].join('\n'),
  );
  assert.deepEqual(tests, [
    { name: 'OrotIntegrationTests.First testPasses', result: 'passed', seconds: 1.751 },
    { name: 'OrotUITests.Second testNeverFinishes', result: 'unfinished', seconds: null },
  ]);
  const markdown = stageMarkdown({ stages, tests });
  assert.match(markdown, /\| test-invocation \(02\.xcresult\) \| interrupted \| 99\.0 \|/);
  assert.match(markdown, /testNeverFinishes \| unfinished \| unknown \|/);
});
