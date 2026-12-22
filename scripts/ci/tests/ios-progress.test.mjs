import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { logTail } from '../ios-progress-log.mjs';
import {
  parseMemory,
  parseProcesses,
  readCommand,
  recordUntil,
  sampleProgress,
  writeCheckpoint,
} from '../ios-progress.mjs';
import { recordStage, stageDeadlineSeconds } from '../ios-job-stages.mjs';
import { workflow } from './fixtures/ios-workflow.mjs';

const udid = '00000000-0000-4000-8000-000000000001';

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-progress-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('log tails keep the last actions and drop arguments, settings and credentials', () => {
  const token = 'ghs_' + 'a'.repeat(36);
  const tail = logTail(
    [
      'Command line invocation:',
      '    /Applications/Xcode.app/usr/bin/xcodebuild test-without-building -xctestrun /tmp/a',
      '',
      'Build settings from command line:',
      '    SYNTHETIC_SETTING = visible',
      '',
      '  xcrun simctl boot synthetic-argument',
      'OROT_SYNTHETIC_VALUE=visible',
      '{"operation":"simctl","arguments":["list","-j"],"phase":"started"}',
      `remote said ${token}`,
      'Authorization: Bearer synthetic-credential',
      'api_key=synthetic-key',
      '    t =    27.22s Find the "encounter-probe-ready" StaticText',
      "Test Case '-[OrotUITests.First testWaits]' started.",
    ].join('\n'),
  );
  assert.doesNotMatch(tail, /xctestrun|visible|synthetic-|ghs_|"list"/);
  assert.match(tail, /"operation":"simctl","arguments":"omitted","phase":"started"/);
  assert.match(tail, /Find the "encounter-probe-ready" StaticText\nTest Case '-\[OrotUITests/);
  assert.equal(
    logTail(Array.from({ length: 5000 }, (_, i) => 'line ' + i).join('\n')).split('\n').length,
    200,
  );
});

test('process samples contain executable names and usage without arguments or paths', () => {
  // Linux `comm` is already the bare name, and its `ps` rejects `-c` together with `-o`.
  const selection = process.platform === 'darwin' ? '-Aceo' : '-Aeo';
  const real = execFileSync('ps', [selection, 'pcpu,rss,comm'], { encoding: 'utf8' });
  const processes = parseProcesses(real);
  assert.ok(processes.count > 1);
  assert.ok(processes.byCpu.length <= 12 && processes.byMemory.length <= 12);
  for (const entry of processes.byCpu)
    assert.deepEqual(Object.keys(entry), ['name', 'cpu', 'rssMb']);
  assert.deepEqual(parseProcesses('%CPU RSS COMM\n 12.5 2048 Simulator Helper\n').byCpu, [
    { name: 'Simulator Helper', cpu: 12.5, rssMb: 2 },
  ]);
  assert.equal(parseProcesses(null), null);
  assert.deepEqual(
    parseMemory(
      'Statistics: (page size of 16384 bytes)\nPages free: 64.\nPages wired down: 128.\nPages occupied by compressor: 192.\n',
    ),
    { freeMb: 1, wiredMb: 2, compressorMb: 3 },
  );
});

test('a command that never answers is abandoned and the sample is still written', async (t) => {
  const stalled = await readCommand('/bin/sleep', ['30'], 200);
  assert.equal(stalled.output, null);
  assert.ok(stalled.elapsedMs < 2000);
  const directory = temporary(t);
  const read = async () => ({ output: null, elapsedMs: 5000 });
  await sampleProgress(directory, 0, 42, { read });
  const sample = JSON.parse(readFileSync(join(directory, 'progress-samples.jsonl'), 'utf8'));
  assert.equal(sample.lateMs, 42);
  assert.equal(sample.memory, null);
  assert.equal(sample.simulator, 'not-created');
  assert.ok(sample.diskFreeMb > 0);
  assert.equal(sample.cost.psMs, 5000);
});

test('a checkpoint during app preparation names the running stage and holds only small text', (t) => {
  const directory = temporary(t);
  const devices = join(directory, 'devices');
  const installer = join(devices, udid, 'data/Library/Logs/MobileInstallation');
  mkdirSync(installer, { recursive: true });
  const line = (text) => `Tue Dec 22 13:21:0${text}`;
  writeFileSync(
    join(installer, 'mobile_installation.log.0'),
    [
      line(
        '1 2026 [7] <notice> (0x1) -[MIInstaller x]: Installing <MIInstallableBundle ID=com.orot.mobile; V=1>',
      ),
      line(
        '2 2026 [7] <notice> (0x1) -[MIInstaller x]: Install successful for (Placeholder:com.orot.mobile)',
      ),
      line(
        '9 2026 [7] <notice> (0x1) -[MIInstaller x]: Install successful for (Developer:com.orot.mobile)',
      ),
    ].join('\n'),
  );
  writeFileSync(join(directory, 'simulator-owner.json'), JSON.stringify({ udid }));
  writeFileSync(
    join(directory, 'ui-preparation.log'),
    "Test Case '-[Host testConnects]' started.\n    t = 0.0s Start Test at 2026-12-22 13:22:00.123\n",
  );
  mkdirSync(join(directory, 'host-preparation.xcresult'));
  const env = { OROT_JOB_STAGES: join(directory, 'stages.jsonl') };
  const now = Date.now();
  const stage = (name, event, startedAt, at, outcome) =>
    recordStage({ stage: name, event, startedAt, at, outcome }, env);
  stage('simulator-boot', 'started', now - 250_000, now - 250_000);
  stage('simulator-boot', 'finished', now - 250_000, now - 130_000, 'completed');
  stage('app-preparation', 'started', now - 130_000, now - 130_000);
  const target = writeCheckpoint(directory, 'minute-5', now, devices);
  assert.deepEqual(readdirSync(target).toSorted(), [
    'stages.jsonl',
    'timeline.json',
    'ui-preparation.log.tail.txt',
  ]);
  const timeline = JSON.parse(readFileSync(join(target, 'timeline.json'), 'utf8'));
  assert.deepEqual(
    timeline.stages.map(({ stage: name, outcome, seconds }) => [name, outcome, seconds]),
    [
      ['simulator-boot', 'completed', 120],
      ['app-preparation', 'interrupted', 130],
    ],
  );
  assert.deepEqual(timeline.installs, [
    { app: 'com.orot.mobile', event: 'started', at: 'Tue Dec 22 13:21:01 2026' },
    { app: 'com.orot.mobile', event: 'successful', at: 'Tue Dec 22 13:21:09 2026' },
  ]);
  assert.deepEqual(timeline.testStarts, ['2026-12-22 13:22:00.123']);
  assert.equal(timeline.tests[0].result, 'unfinished');
});

test('recording starts at once, continues across checkpoints and reports a late timer', async (t) => {
  const directory = temporary(t);
  const seen = [];
  const sample = async (_, index, lateMs) => seen.push([index, lateMs]);
  const env = { OROT_JOB_STARTED_AT_MS: String(Date.now() - 9_700) };
  await recordUntil(directory, 'first', 10, { env, intervalMs: 100, sample });
  assert.ok(seen.length >= 2, String(seen.length));
  assert.ok(seen.every(([index, lateMs], position) => index === position && lateMs >= 0));
  assert.deepEqual(readdirSync(join(directory, 'progress')), ['first']);
  // A checkpoint whose time has passed is written without waiting for another sample.
  await recordUntil(directory, 'second', 1, { env, sample: () => assert.fail('late sample') });
  assert.deepEqual(readdirSync(join(directory, 'progress')).toSorted(), ['first', 'second']);
  await assert.rejects(recordUntil(directory, 'third', 1, { env: {} }), /job start time/);
});

test('the recorder ends on the signal that a workflow cancel step sends', async (t) => {
  const directory = temporary(t);
  const result = spawnSync(
    process.execPath,
    ['scripts/ci/ios-progress.mjs', directory, 'minute-5', '300'],
    { env: { ...process.env, OROT_JOB_STARTED_AT_MS: String(Date.now()) }, timeout: 2500 },
  );
  assert.equal(result.signal, 'SIGTERM');
  assert.ok(readFileSync(join(directory, 'progress-samples.jsonl'), 'utf8').includes('"index":0'));
});

test('only observation runs in the background, directly after host bootstrap', () => {
  const { steps } = workflow('.github/workflows/ios-focused.yml').jobs.execution;
  const index = steps.findIndex((step) => step.uses?.endsWith('/ios-progress-evidence'));
  assert.match(steps[index - 1].uses, /ios-host-bootstrap$/);
  assert.equal(index, 2);
  assert.deepEqual(
    steps.filter((step) => step.background),
    [steps[index]],
  );
  assert.deepEqual(steps.at(-1), { cancel: steps[index].id });
  // Test steps stay in the foreground without an exemption, so their exit status decides the job.
  // GitHub fails the job at the implicit `wait-all` for a failed background step without this exemption.
  assert.deepEqual(
    steps.filter((step) => 'continue-on-error' in step),
    [steps[index]],
  );
  assert.equal(steps[index]['continue-on-error'], true);

  const action = workflow('.github/actions/ios-progress-evidence/action.yml').runs.steps;
  const commands = action.flatMap((step) => step.run ?? []);
  const due = commands.map((command) => Number(/ (\d+)$/.exec(command)[1]));
  for (const command of commands) assert.match(command, /^exec node /);
  assert.deepEqual(due, [300, 600, 900]);
  assert.ok(due.at(-1) + 60 <= stageDeadlineSeconds['test-invocation']);
  for (const step of action) assert.equal(step['continue-on-error'], true);
  for (const step of action.filter((value) => value.uses))
    assert.match(step.with.path, /\/progress\/minute-\d+$/);
});
