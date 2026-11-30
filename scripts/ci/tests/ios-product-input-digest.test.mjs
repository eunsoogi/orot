import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildInputDigest } from '../ios-test-product-context.mjs';

test('batched HEAD bytes preserve index selection, ordering and unusual path names', () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-digest-'));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  try {
    git('init', '-q');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'user.name', 'Fixture');
    mkdirSync(join(root, 'packages'), { recursive: true });
    for (const name of ['한글', 'line\nbreak', 'space name'])
      writeFileSync(join(root, 'packages', name), name);
    git('add', '.');
    git('commit', '-qm', 'fixture');
    writeFileSync(join(root, 'packages', '한글'), 'changed but not committed');
    const files = git('ls-files', '-z').toString().split('\0').filter(Boolean).sort();
    const expected = createHash('sha256');
    for (const file of files) {
      const bytes = git('show', 'HEAD:' + file);
      expected.update(JSON.stringify([file, bytes.length]));
      expected.update(bytes);
    }
    const original = expected.digest('hex');
    assert.equal(buildInputDigest(root), original);
    git('add', 'packages/한글');
    assert.equal(buildInputDigest(root), original);
    writeFileSync(join(root, 'packages', 'new'), 'new');
    git('add', 'packages/new');
    assert.throws(() => buildInputDigest(root), /missing HEAD blob/);
    git('reset', '-q', '--', 'packages/new');
    git('rm', '-q', '--cached', 'packages/한글');
    const remaining = createHash('sha256');
    for (const file of files.filter((name) => name !== 'packages/한글')) {
      const bytes = git('show', 'HEAD:' + file);
      remaining.update(JSON.stringify([file, bytes.length]));
      remaining.update(bytes);
    }
    const expectedRemaining = remaining.digest('hex');
    assert.notEqual(expectedRemaining, original);
    assert.equal(buildInputDigest(root), expectedRemaining);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
