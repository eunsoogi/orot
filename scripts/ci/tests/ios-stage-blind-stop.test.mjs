import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readStages, stageDeadlineSeconds } from '../ios-job-stages.mjs';

const runner = fileURLToPath(new URL('../run-ios-stage.mjs', import.meta.url));
const graceMs = 6_000;

/** Stop a stage on a Mac whose `ps` never answers, as in hosted runs 52247952423, 52463641300 and 52475030199. */
function stopBlind(program) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-blind-stop-'));
  try {
    writeFileSync(join(directory, 'ps'), '#!/bin/sh\nexec /bin/sleep 30\n', { mode: 0o755 });
    const pids = join(directory, 'pids');
    const stages = join(directory, 'stages.jsonl');
    const { status, stderr } = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { runStage } from ${JSON.stringify(runner)};
process.exit(await runStage('tests', [process.execPath, '-e', process.env.PROGRAM], { stopGraceMs: ${graceMs} }));`,
      ],
      {
        encoding: 'utf8',
        timeout: 40_000,
        killSignal: 'SIGKILL',
        env: {
          ...process.env,
          PATH: directory + ':' + process.env.PATH,
          PROGRAM: `require('node:fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n');${program}`,
          OROT_JOB_STAGES: stages,
          OROT_JOB_STARTED_AT_MS: String(Date.now() + 2_500 - stageDeadlineSeconds.tests * 1000),
        },
      },
    );
    const [, stopping, finished] = readStages(stages);
    const left = readFileSync(pids, 'utf8')
      .trim()
      .split('\n')
      .map(Number)
      .filter((pid) => {
        try {
          process.kill(pid, 'SIGKILL');
          return true;
        } catch (error) {
          if (error.code === 'ESRCH') return false;
          throw error;
        }
      });
    return { status, stderr, left, outcome: finished.outcome, waitedMs: finished.at - stopping.at };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('a stop without any process list', () => {
  test('ends as soon as the interrupted command is gone', () => {
    const { status, outcome, left, waitedMs, stderr } = stopBlind('setInterval(() => {}, 1000)');
    assert.deepEqual([status, outcome, left], [124, 'timed-out', []], stderr);
    assert.ok(waitedMs < graceMs, `waited ${waitedMs} ms`);
  });

  test('gives a child of an ended command its grace period and then ends it too', () => {
    const child = `require('node:fs').appendFileSync(process.env.PIDS, process.pid + '\\n');process.on('SIGINT', () => {});setInterval(() => {}, 1000)`;
    const { status, outcome, left, waitedMs, stderr } = stopBlind(
      `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'ignore', env: { ...process.env, PIDS: require('node:path').join(process.env.PATH.split(':')[0], 'pids') } });setInterval(() => {}, 1000)`,
    );
    assert.deepEqual([status, outcome, left], [124, 'timed-out', []], stderr);
    assert.ok(waitedMs >= graceMs, `waited ${waitedMs} ms`);
  });
});
