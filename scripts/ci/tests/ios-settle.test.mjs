import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkpointAfter } from '../ios-compare-checkpoint.mjs';
import { jobLimitSeconds, readStages, stageLimitSeconds } from '../ios-job-stages.mjs';
import { hasSettled, settleBeforePreparation, settleRule, settleWay } from '../ios-settle.mjs';

const list = (at, processors, intervalSeconds = 20) => ({
  at: new Date(at).toISOString(),
  intervalSeconds,
  addedCpuSeconds: processors * intervalSeconds,
  processes: [],
});

/** A synthetic job directory whose Simulator boot has just finished. */
function job(attempt, lists = [], now = Date.now()) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-settle-'));
  const boot = now - 100_000;
  const env = {
    GITHUB_RUN_ATTEMPT: attempt,
    OROT_JOB_STARTED_AT_MS: String(now - 300_000),
    OROT_JOB_STAGES: join(directory, 'stages.jsonl'),
  };
  writeFileSync(
    env.OROT_JOB_STAGES,
    JSON.stringify({ stage: 'simulator-boot', event: 'finished', startedAt: boot, at: boot }) +
      '\n',
  );
  writeFileSync(
    join(directory, 'process-cpu.jsonl'),
    lists.map(([after, value]) => JSON.stringify(list(boot + after * 1000, value)) + '\n').join(''),
  );
  return { directory, env, end: () => rmSync(directory, { recursive: true, force: true }) };
}

test('attempts alternate between the present way and the wait', () => {
  assert.deepEqual(['1', '2', '3', '20'].map(settleWay), ['present', 'wait', 'present', 'wait']);
  for (const value of [undefined, '', '0', 'x']) assert.throws(() => settleWay(value));
});

test('settled needs two quiet lists in a row that lie after the boot', () => {
  const boot = 1_800_000_000_000;
  const at = (...rows) => rows.map(([after, value]) => list(boot + after * 1000, value));
  assert.equal(hasSettled(at([25, 1], [45, 1.5]), boot), true);
  assert.equal(hasSettled(at([25, 1], [45, 1.6]), boot), false);
  assert.equal(hasSettled(at([25, 1], [45, 3], [65, 1]), boot), false);
  // The first list covers time before the boot ended.
  assert.equal(hasSettled(at([10, 1], [30, 1]), boot), false);
  assert.equal(hasSettled([{ at: '2026-12-26T00:00:00Z', intervalSeconds: null }], boot), false);
  assert.equal(hasSettled([], boot), false);
});

test('the wait leaves room for the longest app preparation and its stop', () => {
  assert.ok(
    settleRule.latestEndSeconds + stageLimitSeconds['app-preparation'] + 100 < jobLimitSeconds,
  );
});

test('the present way does not wait, and the wait ends when settled, at its limit and at the job second', async (t) => {
  const quiet = [
    [25, 1],
    [45, 1],
  ];
  const busy = [
    [25, 3],
    [45, 3],
  ];
  const short = { ...settleRule, limitSeconds: 0.2 };
  // The job began 300 seconds ago, so this job second has passed already.
  const late = { ...settleRule, latestEndSeconds: 200 };
  for (const [attempt, lists, rule, outcome] of [
    ['1', busy, settleRule, 'not-used'],
    ['2', quiet, settleRule, 'settled'],
    ['2', busy, short, 'limit'],
    ['2', [], short, 'limit'],
    ['2', busy, late, 'limit'],
  ]) {
    const { directory, env, end } = job(attempt, lists);
    t.after(end);
    assert.equal(await settleBeforePreparation(directory, { env, rule, pollMs: 20 }), outcome);
    const settle = readStages(env.OROT_JOB_STAGES).filter((row) => row.stage !== 'simulator-boot');
    assert.deepEqual(
      settle.map(({ stage, event }) => [stage, event]),
      [
        ...(attempt === '2' ? [['simulator-settle', 'started']] : []),
        ['simulator-settle', 'finished'],
      ],
    );
    assert.equal(settle.at(-1).outcome, outcome);
  }
});

test('only app preparation of the comparison waits, before its own clock starts', (t) => {
  const { directory, env, end } = job('2', [
    [25, 1],
    [45, 1],
  ]);
  t.after(end);
  const run = (stage, extra) =>
    spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../run-ios-stage.mjs', import.meta.url)), stage, '--', 'true'],
      { env: { ...process.env, ...env, ...extra }, encoding: 'utf8' },
    );
  assert.equal(run('tests', { OROT_SETTLE_COMPARISON: 'on' }).status, 0);
  assert.equal(run('app-preparation', {}).status, 0);
  assert.equal(readFileSync(env.OROT_JOB_STAGES, 'utf8').includes('simulator-settle'), false);
  const { status, stdout } = run('app-preparation', { OROT_SETTLE_COMPARISON: 'on' });
  assert.equal(status, 0);
  assert.match(stdout, /IOS_SETTLE way=wait outcome=settled/);
  const rows = readStages(env.OROT_JOB_STAGES).slice(-4);
  assert.deepEqual(
    rows.map((row) => row.stage),
    ['simulator-settle', 'simulator-settle', 'app-preparation', 'app-preparation'],
  );
  assert.ok(rows[2].startedAt >= rows[1].at);
});

test('the extra checkpoints follow their stage event and end with the job', async (t) => {
  const { directory, env, end } = job('1', [[25, 1]]);
  t.after(end);
  const boot = { stage: 'simulator-boot', event: 'finished', seconds: 0 };
  const target = await checkpointAfter(directory, 'boot-end', boot, { env, pollMs: 10 });
  assert.equal(readStages(join(target, 'process-cpu.jsonl')).length, 1);
  assert.equal(readStages(join(target, 'stages.jsonl')).length, 1);
  const preparation = { stage: 'app-preparation', event: 'started', seconds: 60 };
  const waiting = checkpointAfter(directory, 'preparation-minute-1', preparation, {
    env,
    pollMs: 10,
  });
  writeFileSync(join(directory, 'progress-finished'), '');
  assert.equal(await waiting, null);
});
