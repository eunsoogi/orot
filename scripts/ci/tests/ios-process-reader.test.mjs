import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { recordStage } from '../ios-job-stages.mjs';
import { recordUntil, writeCheckpoint } from '../ios-progress.mjs';
import {
  busiestProcesses,
  processCpuPath,
  processCpuRecorder,
  readProcessCpu,
} from '../ios-process-reader.mjs';

const start = 1_800_000_000_000;
const list = (...rows) =>
  [
    `Processes: ${rows.length} total, 1 running, 9 threads `,
    '2026/12/25 13:12:09',
    'Load Avg: 409.27, 207.06, 94.79 ',
    '',
    'PID    TIME     COMMAND         ',
    ...rows,
    '',
  ].join('\n');
const first = list('412    00:10.00 diagnosticd     ', '31+    01:00:05 kernel_task     ');
const second = list(
  '412    00:12.50 diagnosticd     ',
  '500    00:04.00 News Widget     ',
  '501    00:01.25 News Widget     ',
  '31     01:00:05 kernel_task     ',
);

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-process-reader-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function records(...chunks) {
  const written = [];
  let now = start;
  const read = processCpuRecorder(
    (record) => written.push(record),
    () => (now += 20_000),
  );
  for (const chunk of chunks) read(chunk);
  return written;
}

test('each list holds names, accumulated CPU time and the time since the list before', () => {
  // A stalled host prints a list in pieces, so the end of a chunk says nothing about the end of a list.
  const text = first + second;
  const whole = records(text);
  assert.deepEqual(records(...text.match(/[^]{1,7}/g)), whole);
  assert.deepEqual(whole[0].processes, [
    { name: 'kernel_task', cpuSeconds: 3605, addedSeconds: 3605 },
    { name: 'diagnosticd', cpuSeconds: 10, addedSeconds: 10 },
  ]);
  assert.equal(whole[0].intervalSeconds, null);
  assert.deepEqual(whole[1], {
    at: new Date(start + 40_000).toISOString(),
    intervalSeconds: 20,
    addedCpuSeconds: 7.75,
    processes: [
      { name: 'News Widget', cpuSeconds: 5.25, addedSeconds: 5.25 },
      { name: 'diagnosticd', cpuSeconds: 12.5, addedSeconds: 2.5 },
    ],
  });
});

test('a process number that was reused counts as a new process', () => {
  const reused = list('412    00:00.50 mds             ');
  assert.deepEqual(records(first, reused)[1].processes, [
    { name: 'mds', cpuSeconds: 0.5, addedSeconds: 0.5 },
  ]);
});

test('the busiest processes of a stage leave out the time before it', () => {
  const taken = records(first, second, second.replace('00:12.50', '00:42.50'));
  assert.deepEqual(busiestProcesses(taken, start + 40_000), [
    { name: 'diagnosticd', addedSeconds: 30 },
  ]);
  assert.equal(busiestProcesses(taken, start)[0].name, 'diagnosticd');
  assert.deepEqual(busiestProcesses([...taken, { at: taken[0].at, ended: 'x' }], Infinity), []);
});

test('the reader outlives its step, needs no new program and ends with the job', async (t) => {
  const directory = temporary(t);
  // The replaced monitor records how often it was started and prints a second list on its own.
  writeFileSync(
    join(directory, 'top'),
    `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(join(directory, 'started'))}, process.pid + ' ' + process.argv.slice(2).join(' ') + '\\n');
process.stdout.write(${JSON.stringify(first)});
setTimeout(() => process.stdout.write(${JSON.stringify(second)}), 200);
setInterval(() => {}, 1000);
`,
    { mode: 0o755 },
  );
  const env = { ...process.env, PATH: directory + ':' + process.env.PATH };
  const step = spawnSync(
    process.execPath,
    ['scripts/ci/ios-process-reader.mjs', 'start', directory],
    { env, encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(step.status, 0, step.stderr);
  const until = async (ready) => {
    for (let attempt = 0; attempt < 400 && !ready(); attempt++) await delay(25);
    assert.ok(ready());
  };
  await until(() => readProcessCpu(directory).length === 2);
  const [pid, ...options] = readFileSync(join(directory, 'started'), 'utf8').trim().split(/\s+/);
  assert.equal(options.join(' '), '-l 0 -s 20 -F -R -stats pid,time,command');
  execFileSync(process.execPath, ['scripts/ci/ios-progress.mjs', 'finish', directory]);
  await until(() => {
    try {
      return !process.kill(Number(pid), 0);
    } catch (error) {
      return error.code === 'ESRCH';
    }
  });
  assert.equal(readProcessCpu(directory).length, 2);
});

test('a reader that cannot run says so instead of showing an idle host', (t) => {
  const directory = temporary(t);
  const result = spawnSync(
    process.execPath,
    ['scripts/ci/ios-process-reader.mjs', 'read', directory],
    { env: { ...process.env, PATH: directory }, encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(readProcessCpu(directory)[0].ended, /stopped before the job finished/);
});

test('the app preparation checkpoint is due three minutes after that stage began', async (t) => {
  const directory = temporary(t);
  const now = Date.now();
  const sample = async () => {};
  const record = (seconds, startedAgo) =>
    recordUntil(directory, 'app-preparation', seconds, {
      env: { OROT_JOB_STARTED_AT_MS: String(now - startedAgo * 1000) },
      sample,
      after: { stage: 'app-preparation', seconds: 180 },
    });
  // A job without this stage goes on to its next checkpoint at the usual time.
  assert.equal(await record(600, 600), null);
  const env = { OROT_JOB_STAGES: join(directory, 'stages.jsonl') };
  const startedAt = now - 180_000;
  recordStage({ stage: 'app-preparation', event: 'started', startedAt, at: startedAt }, env);
  writeFileSync(
    processCpuPath(directory),
    records(first, second)
      .map((entry) => JSON.stringify(entry) + '\n')
      .join('') + '{"at":"unfinished',
  );
  // Due at second 680 of the job, after the checkpoint of minute 10, so this step does not wait for it.
  assert.equal(await record(600, 680), null);
  assert.equal(existsSync(join(directory, 'progress')), false);
  assert.equal(await record(900, 680), join(directory, 'progress/app-preparation'));
  assert.ok(existsSync(join(directory, 'progress/app-preparation/process-cpu.jsonl')));
  const target = writeCheckpoint(directory, 'again', now);
  const { busiestSincePreparation } = JSON.parse(
    readFileSync(join(target, 'timeline.json'), 'utf8'),
  );
  // The synthetic lists are from a later date than this stage, so both processes count.
  assert.deepEqual(busiestSincePreparation, [
    { name: 'News Widget', addedSeconds: 5.25 },
    { name: 'diagnosticd', addedSeconds: 2.5 },
  ]);
});
