import assert from 'node:assert/strict';
import test from 'node:test';
import { awaitPullRequestCompile } from '../ios-compile-pull-request.mjs';
import { miss } from './ios-compile-proof-fixtures.mjs';
import { context, mac, now, pullRun, reader } from './ios-compile-pull-request-fixtures.mjs';

const { run } = pullRun();
const awaited = { runId: run.id, attempt: run.run_attempt, source: run.head_sha };

/** Follow one run through the given states; the last one stays. An Error state fails every read. */
async function follow(states) {
  let time = now;
  let step = 0;
  const seen = [];
  const read = async (path) => {
    const state = states[Math.min(step, states.length - 1)];
    if (state instanceof Error) throw state;
    return reader([state]).read(path);
  };
  const decision = await awaitPullRequestCompile(context, awaited, read, {
    clock: () => time,
    sleep: async (ms) => {
      time += ms;
      step += 1;
    },
    log: (line) => seen.push(line),
  });
  return { decision, polls: seen.length, minutes: (time - now) / 60_000 };
}

const waiting = pullRun({ build: mac.waiting });
const running = pullRun({ build: mac.running });
const accepted = { reuse: true, reason: 'awaited-pull-request-compile', ...awaited };

test('the new commit passes only after the awaited compile succeeded', async () => {
  const { decision, polls } = await follow([waiting, waiting, running, running, pullRun()]);
  assert.deepEqual(decision, accepted);
  assert.equal(polls, 5);
});

test('a compile that fails, is cancelled, times out or never gets a Mac is not accepted', async () => {
  for (const [state, reason] of [
    ['failure', 'awaited-compile-failure'],
    ['cancelled', 'awaited-compile-cancelled'],
    ['timedOut', 'awaited-compile-timed_out'],
    ['unallocated', 'awaited-compile-cancelled'],
  ]) {
    const finished = pullRun({ build: mac[state] });
    assert.deepEqual((await follow([waiting, finished])).decision, miss(reason), state);
    // GitHub can mark the run itself later than the compile job.
    const reporting = pullRun({
      build: mac[state],
      run: { status: 'in_progress', conclusion: null },
    });
    assert.deepEqual((await follow([running, reporting])).decision, miss(reason), state);
  }
});

test('a success without evidence of identical compiled inputs is not accepted', async () => {
  assert.deepEqual(
    (await follow([running, pullRun({ compiled: null })])).decision,
    miss('awaited-unproven-inputs'),
  );
});

test('a new attempt, another commit or another branch ends the wait with a compile', async () => {
  const cases = [
    [{ run_attempt: 2 }, 'awaited-attempt-replaced'],
    [{ head_sha: 'b'.repeat(40) }, 'awaited-run-untrusted'],
    [{ head_branch: 'work/other' }, 'awaited-run-untrusted'],
  ];
  for (const [changes, reason] of cases)
    assert.deepEqual((await follow([waiting, pullRun({ run: changes })])).decision, miss(reason));
});

test('the wait has a limit and then compiles', async () => {
  const { decision, minutes } = await follow([waiting]);
  assert.deepEqual(decision, miss('awaited-compile-timeout'));
  assert.ok(minutes >= 120 && minutes < 122, String(minutes));
});

test('one failed read keeps the wait, repeated failures compile', async () => {
  const down = new Error('GitHub API 502');
  const recovered = [waiting, down, down, down, down, waiting, down, pullRun()];
  assert.deepEqual((await follow(recovered)).decision, accepted);
  assert.deepEqual((await follow([waiting, down])).decision, miss('awaited-compile-unreadable'));
});
