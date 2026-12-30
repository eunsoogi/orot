import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readStages } from '../ios-job-stages.mjs';
import { serviceWay, stoppedServices } from '../ios-service-limits.mjs';

const udid = '11111111-2222-4333-8444-555555555555';
const runner = fileURLToPath(new URL('../run-ios-stage.mjs', import.meta.url));

/**
 * End a synthetic boot. `xcrun` runs the real script with a synthetic `launchctl` of the runtime; the one in PATH
 * stands for the Mac's own and must never be called.
 */
function endBoot({ attempt = '2', comparison = 'on', root = true, stuck = '', owner = udid } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-services-'));
  try {
    const runtime = join(directory, 'runtime');
    mkdirSync(join(runtime, 'bin'), { recursive: true });
    const calls = join(directory, 'calls');
    const program = (path, text) => writeFileSync(path, '#!/bin/sh\n' + text, { mode: 0o755 });
    program(
      join(runtime, 'bin/launchctl'),
      `echo "$*" >> '${calls}'
[ "$1" = list ] && printf '77\\t0\\tcom.apple.SpringBoard\\n-\\t0\\tcom.apple.chronod\\n${stuck && `88\\t0\\t${stuck}\\n`}'
exit 0`,
    );
    program(join(directory, 'launchctl'), `echo HOST >> '${calls}'`);
    program(
      join(directory, 'xcrun'),
      `echo "xcrun $1 $2 $3 $4" >> '${calls}'
shift 3
${root ? `SIMULATOR_ROOT='${runtime}'; export SIMULATOR_ROOT` : 'unset SIMULATOR_ROOT'}
exec "$@"`,
    );
    writeFileSync(join(directory, 'simulator-owner.json'), JSON.stringify({ udid: owner }));
    const stages = join(directory, 'stages.jsonl');
    const { status, stderr } = spawnSync(
      process.execPath,
      [runner, 'simulator-boot', '--', '/usr/bin/true'],
      {
        encoding: 'utf8',
        timeout: 30_000,
        killSignal: 'SIGKILL',
        env: {
          ...process.env,
          PATH: directory + ':' + process.env.PATH,
          GITHUB_RUN_ATTEMPT: attempt,
          OROT_SERVICE_COMPARISON: comparison,
          OROT_JOB_STAGES: stages,
          OROT_JOB_STARTED_AT_MS: String(Date.now() - 100_000),
        },
      },
    );
    const report = join(directory, 'service-limits.json');
    return {
      status,
      stderr,
      calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [],
      outcome: readStages(stages).findLast(({ stage }) => stage === 'service-limits')?.outcome,
      report: existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : null,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('attempts alternate between the present way and the stopped services', () => {
  assert.deepEqual(['1', '2', '9', '10'].map(serviceWay), [
    'present',
    'stopped-services',
    'present',
    'stopped-services',
  ]);
  for (const value of [undefined, '', '0', 'x']) assert.throws(() => serviceWay(value));
});

test('an even attempt stops exactly the named services with one program start', () => {
  const { status, calls, outcome, report, stderr } = endBoot();
  assert.equal(status, 0, stderr);
  assert.deepEqual(calls, [
    `xcrun simctl spawn ${udid} /bin/sh`,
    ...stoppedServices.flatMap((label) =>
      ['disable', 'bootout'].map((verb) => `${verb} system/${label}`),
    ),
    'list',
  ]);
  assert.equal(outcome, 'stopped');
  assert.deepEqual([report.disabled, report.running], [[...stoppedServices], []]);
});

test('a service that goes on running is named and the job is not counted as the new way', () => {
  const { status, outcome, report } = endBoot({ stuck: 'com.apple.homed' });
  assert.equal(status, 0);
  assert.equal(outcome, 'incomplete');
  assert.deepEqual(report.running, ['com.apple.homed']);
});

test('without the root of the runtime the services of the Mac stay untouched', () => {
  const { status, calls, outcome } = endBoot({ root: false });
  assert.deepEqual([status, outcome], [0, 'incomplete']);
  assert.deepEqual(calls, [`xcrun simctl spawn ${udid} /bin/sh`]);
});

test('the present way, main and an inexact Simulator start nothing', () => {
  assert.deepEqual(endBoot({ attempt: '1' }).outcome, 'not-used');
  for (const options of [{ attempt: '1' }, { comparison: '' }, { owner: 'booted' }]) {
    const { status, calls } = endBoot(options);
    assert.deepEqual([status, calls], [0, []]);
  }
});
