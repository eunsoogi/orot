// Xcode compilation cache of the hosted Release test product. No device or distribution build reads it.
// Xcode addresses every entry by the compiler, flags and file contents, so an older cache is safe to
// start from: a changed file finds no entry and is compiled.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { finalizeCompileCache, prepareCompileCache } from './ios-compile-cache.mjs';
import { hashCurrentInputs } from './ios-cache-inputs.mjs';
import { iosTestBuildSpec } from './ios-test-config.mjs';

export const testCompileCachePath = 'artifacts/ios-test-compile-cache';

/**
 * Saving starts at the latest this long after checkout. It took up to 20 seconds, the job then needed up to 12 more,
 * and GitHub counts from up to 5 seconds before checkout. A later save could end the job as cancelled.
 */
export const saveDeadlineSeconds = 1160;

// These decide when a new cache is worth saving, not whether an entry matches. The app's own files and
// project are left out, because every change to them would otherwise store another copy.
const savedInputs = [
  'pnpm-lock.yaml',
  'apps/mobile/ios/Podfile.lock',
  'apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved',
  'vendor/patches',
  'vendor/onnxruntime-swift-package-manager',
  'scripts/ci/build-ios-tests.mjs',
  'scripts/ci/ios-test-config.mjs',
];

/** The cache runs only for the Release test product, and `compile_cache=off` turns it off for one run. */
export function testCompileCachePolicy(profile, requested = '') {
  if (requested !== '' && requested !== 'on') return { enabled: false, reason: 'turned-off' };
  if (iosTestBuildSpec(profile).configuration !== 'Release')
    return { enabled: false, reason: 'not-release' };
  return { enabled: true, reason: 'enabled' };
}

/** The toolchain is readable in the prefix, so a fallback can never select another Xcode or SDK. */
export function testCompileCacheKeys(toolchain, repositoryRoot = process.cwd()) {
  const identity = [
    toolchain.runnerOs,
    toolchain.runnerArch,
    toolchain.xcodeBuild,
    toolchain.sdkBuild,
  ];
  if (!identity.every((part) => /^[A-Za-z0-9]+$/.test(part ?? '')))
    throw new Error('The compile cache needs a complete toolchain identity');
  const prefix = `orot-ios-test-release-cas-v1-${identity.join('-')}-`;
  const { fingerprint } = hashCurrentInputs(repositoryRoot, savedInputs);
  return { prefix, key: prefix + fingerprint.slice(0, 24) };
}

const expected = (toolchain) => ({
  mode: 'xcode-cas',
  toolchain,
  dependencyFingerprint: 'content-addressed',
  generatedInputFingerprint: 'content-addressed',
  flagsFingerprint: 'content-addressed',
});

/** Name what was restored: `exact`, `partial` from a stopped build, `older`, or `missing`. */
export function prepareTestCompileCache(path, { key, matchedKey, toolchain }) {
  const result = prepareCompileCache(path, expected(toolchain));
  let classification = 'missing';
  if (result.hit) {
    if (matchedKey === key) classification = 'exact';
    else classification = matchedKey?.includes('-partial-') ? 'partial' : 'older';
  }
  return { classification, reason: result.reason, bytes: result.totalBytes ?? 0 };
}

/**
 * Decide whether this build stores its cache, and under which key.
 * A stopped build stores what it compiled under a key of its own, because a key can be written only once.
 * Branches store a complete cache only when they had none to start from. That limits copies in the
 * shared repository storage.
 */
export function testCompileCacheSaveKey({
  key,
  classification,
  outcome,
  ref,
  runId,
  attempt,
  secondsSinceCheckout,
}) {
  const skip = (reason) => ({ saveKey: '', reason });
  if (!['completed', 'timed-out'].includes(outcome)) return skip('build-' + (outcome ?? 'missing'));
  if (secondsSinceCheckout > saveDeadlineSeconds) return skip('no-time-left');
  if (outcome === 'timed-out')
    return { saveKey: `${key}-partial-${runId}-${attempt}`, reason: 'stopped-build' };
  if (classification === 'exact') return skip('already-stored');
  if (classification === 'older' && ref !== 'refs/heads/main') return skip('branch-uses-older');
  return { saveKey: key, reason: 'new-cache' };
}

const validateStore = (store) =>
  execFileSync('xcrun', ['llvm-cas', '--cas', store, '--validate'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    timeout: 20_000,
  });

/**
 * Check and close every store before it is measured. Xcode reserves up to 37 GiB of empty file space per
 * open store and gives it back only on a clean close, which a stopped build never reaches.
 */
export function finalizeTestCompileCache(path, toolchain, validate = validateStore) {
  const indexes = existsSync(path)
    ? readdirSync(path, { recursive: true }).filter((name) => /(?:^|\/)v\d+\.index$/.test(name))
    : [];
  try {
    for (const store of new Set(indexes.map((name) => dirname(dirname(name)))))
      // The tool crashes on a relative path.
      validate(resolve(path, store));
  } catch {
    return { saveable: false, reason: 'store_invalid' };
  }
  return finalizeCompileCache(path, expected(toolchain));
}

/** Count Xcode's own cache notes. The quiet build log leaves them out, but the activity log keeps them. */
export function countCacheNotes(directory) {
  if (!existsSync(directory)) return null;
  const logs = readdirSync(directory).filter((name) => name.endsWith('.xcactivitylog'));
  if (!logs.length) return null;
  const text = logs.map((name) =>
    gunzipSync(readFileSync(join(directory, name))).toString('latin1'),
  );
  const count = (pattern) =>
    text.reduce((total, log) => total + (log.match(pattern)?.length ?? 0), 0);
  return {
    hits: count(/replayed cache hit|local cache found for key/gi),
    misses: count(/cache miss(?: for key)?: llvmcas/gi),
  };
}
