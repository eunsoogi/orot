import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  countCacheNotes,
  finalizeTestCompileCache,
  prepareTestCompileCache,
  saveDeadlineSeconds,
  testCompileCacheKeys,
  testCompileCachePolicy,
  testCompileCacheSaveKey,
} from '../ios-test-compile-cache.mjs';

const toolchain = {
  runnerOs: 'macOS',
  runnerArch: 'ARM64',
  developerDir: '/Applications/Xcode_27.2.app/Contents/Developer',
  xcodeBuild: '27B52',
  sdkBuild: '24B8118',
};

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-test-compile-cache-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('only the Release test product uses the cache, and one run can turn it off', () => {
  assert.equal(testCompileCachePolicy('core').enabled, true);
  assert.equal(testCompileCachePolicy('speech', 'on').enabled, true);
  assert.equal(testCompileCachePolicy('provider-data', 'on').reason, 'not-release');
  for (const value of ['off', 'unknown'])
    assert.equal(testCompileCachePolicy('core', value).reason, 'turned-off');
});

test('a fallback prefix never reaches another Xcode, SDK or processor', (t) => {
  // The key hashes files that Git lists, so a small repository stands in for this one.
  const root = temporary(t);
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'pnpm-lock.yaml'), 'before');
  const keys = (change) => testCompileCacheKeys({ ...toolchain, ...change }, root);
  const { prefix, key } = keys();
  assert.ok(key.startsWith(prefix));
  for (const change of [{ xcodeBuild: '27B99' }, { sdkBuild: '24B9' }, { runnerArch: 'X64' }]) {
    const other = keys(change);
    assert.equal(other.key.startsWith(prefix), false);
    assert.equal(key.startsWith(other.prefix), false);
  }
  assert.throws(() => keys({ xcodeBuild: undefined }), /toolchain/);
  writeFileSync(join(root, 'pnpm-lock.yaml'), 'after');
  assert.equal(keys().prefix, prefix);
  assert.notEqual(keys().key, key);
});

test('a restored cache is named by its key and is dropped when its toolchain or contents differ', (t) => {
  const root = join(temporary(t), 'cache');
  const store = () => {
    mkdirSync(join(root, 'cas'), { recursive: true });
    writeFileSync(join(root, 'cas/entry'), 'compiled');
    assert.equal(finalizeTestCompileCache(root, toolchain).saveable, true);
  };
  const prepare = (matchedKey, using = toolchain) =>
    prepareTestCompileCache(root, { key: 'p-new', matchedKey, toolchain: using }).classification;
  store();
  assert.equal(prepare('p-new'), 'exact');
  assert.equal(prepare('p-old'), 'older');
  assert.equal(prepare('p-new-partial-7-1'), 'partial');
  assert.equal(prepare('p-old', { ...toolchain, xcodeBuild: '27B99' }), 'missing');
  assert.equal(prepare('p-old'), 'missing');
  store();
  writeFileSync(join(root, 'cas/entry'), 'cut');
  assert.equal(prepare('p-new'), 'missing');
});

test('a store that a stopped build left open is closed before its size is judged', (t) => {
  const root = join(temporary(t), 'cache');
  const index = join(root, 'plugin/v1.1/v9.index');
  mkdirSync(join(root, 'plugin/v1.1'), { recursive: true });
  writeFileSync(index, 'compiled');
  // The empty space that Xcode reserves counts as file size but holds nothing.
  truncateSync(index, 12 * 1024 ** 3);
  const finalize = (validate) => finalizeTestCompileCache(relative('', root), toolchain, validate);
  assert.equal(finalize(() => {}).reason, 'cache_exceeds_budget');
  const damaged = finalize(() => {
    throw new Error('invalid');
  });
  assert.deepEqual(damaged, { saveable: false, reason: 'store_invalid' });
  const closed = [];
  const result = finalize((store) => {
    closed.push(store);
    truncateSync(index, 8);
  });
  assert.deepEqual(closed, [join(root, 'plugin')]);
  assert.equal(result.saveable, true);
  assert.equal(result.totalBytes, 8);
});

test('a stopped build stores its work under its own key, and copies stay limited', () => {
  const save = (change) =>
    testCompileCacheSaveKey({
      key: 'p-new',
      classification: 'missing',
      outcome: 'completed',
      ref: 'refs/heads/work/example',
      runId: '7',
      attempt: '2',
      secondsSinceCheckout: 900,
      ...change,
    });
  assert.equal(save({}).saveKey, 'p-new');
  assert.equal(save({ classification: 'partial' }).saveKey, 'p-new');
  assert.equal(save({ classification: 'exact' }).saveKey, '');
  assert.equal(save({ classification: 'older' }).saveKey, '');
  assert.equal(save({ classification: 'older', ref: 'refs/heads/main' }).saveKey, 'p-new');
  assert.equal(save({ outcome: 'timed-out' }).saveKey, 'p-new-partial-7-2');
  for (const outcome of ['failed', 'cancelled', 'not-started', undefined])
    assert.equal(save({ outcome }).saveKey, '');
  assert.equal(save({ secondsSinceCheckout: saveDeadlineSeconds + 1 }).reason, 'no-time-left');
});

test('cache notes are counted from the activity log', (t) => {
  const directory = temporary(t);
  assert.equal(countCacheNotes(directory), null);
  const notes = [
    'note: replayed cache hit: llvmcas://1',
    'note: Local cache found for key: llvmcas://2',
    'note: Replay cache hit',
    'note: cache miss: llvmcas://3',
    'note: Local cache miss for key: llvmcas://4',
    'note: Replay cache miss',
  ];
  writeFileSync(join(directory, 'a.xcactivitylog'), gzipSync(notes.join('\r')));
  assert.deepEqual(countCacheNotes(directory), { hits: 2, misses: 2 });
});
