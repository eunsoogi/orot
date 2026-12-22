import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import { workflow } from './fixtures/ios-workflow.mjs';

const step = workflow('.github/workflows/ios-focused.yml').jobs.execution.steps.find((item) =>
  item.run?.includes('run-ios-focused-tests.sh'),
);

/** Run the exact workflow command. Only the XCTest driver is replaced; result checking stays real. */
function runStep(driver) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-exit-status-'));
  const bin = join(directory, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'node'),
    `#!/bin/bash
if [[ "$1" == */run-ios-tests.mjs ]]; then ${driver}; fi
exec ${JSON.stringify(process.execPath)} "$@"
`,
    { mode: 0o755 },
  );
  const run = step.run.replaceAll('artifacts/', directory + '/artifacts/');
  try {
    return spawnSync('/bin/bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', run], {
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        PATH: bin + ':' + process.env.PATH,
        MODE: 'plain',
        PROFILE: 'core',
        TEST_ID:
          'OrotUITests/EncounterReviewUITests/testDeletedRecordingPreventsLateCandidateApproval',
        TEST_RUN: 'products.xctestrun',
        GITHUB_ACTIONS: 'true',
        OROT_JOB_STARTED_AT_MS: String(Date.now()),
        OROT_JOB_STAGES: join(directory, 'stages.jsonl'),
      },
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('the test step result', () => {
  test('keeps the exact exit status of a failed test command', () => {
    assert.equal(runStep('exit 65').status, 65);
  });

  test('fails when the test process disappears', () => {
    assert.equal(runStep('kill -KILL $$').status, 137);
  });

  test('fails when a clean exit leaves no result to verify', () => {
    const result = runStep('exit 0');
    assert.ok(result.status > 0, result.stderr);
    assert.match(result.stdout, /stage=tests outcome=failed/);
  });
});
