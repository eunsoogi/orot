import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readStages, stageDeadlineSeconds } from '../ios-job-stages.mjs';

const script = (name) => fileURLToPath(new URL('../' + name, import.meta.url));
const udid = '11111111-2222-4333-8444-555555555555';

/** Run Node beside a synthetic `xcrun` that records each call, so no real Simulator can be reached. */
function run(args, { owner, env } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-stall-end-'));
  try {
    const calls = join(directory, 'calls');
    writeFileSync(join(directory, 'xcrun'), `#!/bin/sh\necho "$*" >> '${calls}'\n`, {
      mode: 0o755,
    });
    if (owner !== undefined) writeFileSync(join(directory, 'simulator-owner.json'), owner);
    const stages = join(directory, 'stages.jsonl');
    const { status, stdout, stderr } = spawnSync(process.execPath, args, {
      encoding: 'utf8',
      timeout: 30_000,
      killSignal: 'SIGKILL',
      env: {
        ...process.env,
        GITHUB_STEP_SUMMARY: '',
        ...env,
        PATH: directory + ':' + process.env.PATH,
        EVIDENCE: directory,
        OROT_JOB_STAGES: stages,
      },
    });
    return {
      status,
      stages: readStages(stages),
      output: stdout + stderr,
      calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [],
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const stall = (owner) =>
  run(
    [
      '--input-type=module',
      '-e',
      `import { endStall } from ${JSON.stringify(script('ios-stall-end.mjs'))};
process.exitCode = 124;
await endStall(process.env.EVIDENCE);`,
    ],
    { owner },
  );

test('a stall shuts down the Simulator that this job recorded', () => {
  const { status, calls, output } = stall(JSON.stringify({ udid }));
  assert.deepEqual(calls, ['simctl shutdown ' + udid], output);
  assert.equal(status, 124);
});

for (const [name, owner] of [
  ['no owner file', undefined],
  ['a broken owner file', '{"udid":'],
  ['an empty record', 'null'],
  ['no identifier', '{}'],
  ...['', 'all', 'booted', 'iPhone 16 Pro', '-'.repeat(36), udid + ' all', ['all']].map((value) => [
    'the identifier ' + JSON.stringify(value),
    JSON.stringify({ udid: value }),
  ]),
])
  test(`a stall with ${name} shuts nothing down and stays a failure`, () => {
    const { status, calls, output } = stall(owner);
    assert.deepEqual(calls, [], output);
    assert.equal(status, 124);
    assert.match(output, /IOS_STALL_SHUTDOWN outcome=/);
  });

test('a preparation that reaches the job deadline leaves the Simulator alone', () => {
  const startedAt = Date.now() + 1_500 - stageDeadlineSeconds['app-preparation'] * 1000;
  const { status, stages, calls, output } = run(
    [script('run-ios-stage.mjs'), 'app-preparation', '--', '/bin/sleep', '20'],
    {
      owner: JSON.stringify({ udid }),
      env: { GITHUB_ACTIONS: 'true', OROT_JOB_STARTED_AT_MS: String(startedAt) },
    },
  );
  assert.equal(stages.at(-1)?.outcome, 'timed-out', output);
  assert.equal(status, 124);
  assert.deepEqual(calls, []);
});
