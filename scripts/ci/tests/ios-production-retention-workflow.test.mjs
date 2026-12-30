import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { CLI_PATH, FAKE_TOKEN, REPO } from './fixtures/ios-production-retention.mjs';

test('CLI defaults safely to dry-run and rejects arbitrary delete flags', () => {
  const deniedDelete = spawnSync(process.execPath, [CLI_PATH, '--delete'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO },
  });
  assert.equal(deniedDelete.status, 1);
  assert.match(deniedDelete.stderr, /safe default --dry-run/);
  assert.ok(!deniedDelete.stderr.includes(FAKE_TOKEN));

  const conflict = spawnSync(process.execPath, [CLI_PATH, '--dry-run', '--apply'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: FAKE_TOKEN, GITHUB_REPOSITORY: REPO },
  });
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /Cannot combine/);

  const diag = spawnSync(process.execPath, [CLI_PATH, '--diagnostic-only'], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: REPO },
  });
  assert.equal(diag.status, 0);
  assert.match(diag.stdout, /mode=dry-run.*status=unavailable.*evict_count=0/);
});
