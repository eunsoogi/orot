// Xcode compilation cache of the hosted builds: the test products, the production check and the device
// compile check. No build that is installed on a device or distributed reads it.
// Xcode addresses every entry by the compiler, flags and file contents, so an older cache is safe to
// start from: a changed file finds no entry and is compiled.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { finalizeCompileCache, prepareCompileCache } from './ios-compile-cache.mjs';
import { hashCurrentInputs } from './ios-cache-inputs.mjs';
import { iosTestBuildSpec } from './ios-test-config.mjs';

/** GitHub finds a cache only under the path it was stored from, so a new path starts without any. */
export const compileCachePath = 'artifacts/ios-test-compile-cache';

/**
 * Saving starts at the latest this long after checkout. It took up to 20 seconds, the job then needed up to 12 more,
 * and GitHub counts from up to 5 seconds before checkout. A later save could end the job as cancelled.
 */
const saveDeadlineSeconds = 1160;

/**
 * Each build has caches of its own, because its flags give every entry another address. `inputs` are the files
 * that set those flags.
 */
const cachedBuilds = {
  'test-release': {
    prefix: 'orot-ios-test-release-cas-v1',
    sdk: 'iphonesimulator',
    inputs: ['scripts/ci/build-ios-tests.mjs', 'scripts/ci/ios-test-config.mjs'],
    saveDeadlineSeconds,
  },
  'test-debug': {
    prefix: 'orot-ios-test-debug-cas-v1',
    sdk: 'iphonesimulator',
    inputs: ['scripts/ci/build-ios-tests.mjs', 'scripts/ci/ios-test-config.mjs'],
    saveDeadlineSeconds,
  },
  production: {
    prefix: 'orot-ios-production-cas-v1',
    sdk: 'iphonesimulator',
    inputs: ['scripts/ci/build-ios-simulator-app.sh'],
    saveDeadlineSeconds,
  },
  device: {
    prefix: 'orot-ios-device-cas-v1',
    sdk: 'iphoneos',
    // Pull requests wait for this build, so `main` also stores it again after a change of the project. That
    // keeps the app's own entries recent.
    inputs: [
      'scripts/ci/compile-ios-app.sh',
      'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj',
    ],
    // Its job may run for 40 minutes.
    saveDeadlineSeconds: 2 * saveDeadlineSeconds,
    // Every push of a pull request runs this build. Under this share of hits the pull request changed a
    // dependency that many files use, and without a cache of its own each push would compile that again.
    branchReusePercent: 90,
  },
};

/** `production`, `device`, or a test profile, which stands for the test product that it runs. */
export function cachedBuild(name) {
  const id = Object.hasOwn(cachedBuilds, name)
    ? name
    : 'test-' + iosTestBuildSpec(name).configuration.toLowerCase();
  return cachedBuilds[id];
}

// These and the inputs of each build decide when a new cache is worth saving, not whether an entry matches.
// The app's own files are left out, because every change to them would otherwise store another copy.
const savedInputs = [
  'pnpm-lock.yaml',
  'apps/mobile/ios/Podfile.lock',
  'apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved',
  'vendor/patches',
  'vendor/onnxruntime-swift-package-manager',
];

/** Any value that is not known turns the cache off, because a build without it is always right. */
export function compileCachePolicy(requested = '') {
  return ['', 'on', 'xcode-cas'].includes(requested.trim().toLowerCase())
    ? { enabled: true, reason: 'enabled' }
    : { enabled: false, reason: 'turned-off' };
}

/** The toolchain is readable in the prefix, so a fallback can never select another Xcode or SDK. */
export function compileCacheKeys(build, toolchain, repositoryRoot = process.cwd()) {
  const identity = [
    toolchain.runnerOs,
    toolchain.runnerArch,
    toolchain.xcodeBuild,
    toolchain.sdkBuild,
  ];
  if (!identity.every((part) => /^[A-Za-z0-9]+$/.test(part ?? '')))
    throw new Error('The compile cache needs a complete toolchain identity');
  const prefix = `${build.prefix}-${identity.join('-')}-`;
  const { fingerprint } = hashCurrentInputs(repositoryRoot, [...savedInputs, ...build.inputs]);
  return { prefix, key: prefix + fingerprint.slice(0, 24) };
}

const expected = (toolchain) => ({ mode: 'xcode-cas', toolchain });

/** Name what was restored: `exact`, `partial` from a stopped build, `older`, or `missing`. */
export function prepareRestoredCache(path, { key, matchedKey, toolchain }) {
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
 * Branches store a complete cache only when they had none to start from, or one that served a build with
 * `branchReusePercent` too badly. That limits copies in the shared repository storage.
 */
export function compileCacheSaveKey({
  key,
  build,
  classification,
  outcome,
  ref,
  runId,
  attempt,
  secondsSinceCheckout,
  notes,
}) {
  const skip = (reason) => ({ saveKey: '', reason });
  if (!['completed', 'timed-out'].includes(outcome)) return skip('build-' + (outcome ?? 'missing'));
  if (secondsSinceCheckout > build.saveDeadlineSeconds) return skip('no-time-left');
  if (outcome === 'timed-out')
    return { saveKey: `${key}-partial-${runId}-${attempt}`, reason: 'stopped-build' };
  if (classification === 'exact') return skip('already-stored');
  if (classification === 'older' && ref !== 'refs/heads/main') {
    if (!servedBadly(build, notes)) return skip('branch-uses-older');
    return { saveKey: key, reason: 'older-served-badly' };
  }
  return { saveKey: key, reason: 'new-cache' };
}

/** Unknown counts store nothing: another copy is only worth its space when the need is shown. */
function servedBadly({ branchReusePercent }, notes) {
  const found = (notes?.hits ?? 0) + (notes?.misses ?? 0);
  return Boolean(branchReusePercent && found) && notes.hits < (branchReusePercent / 100) * found;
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
export function finalizeStoredCache(path, toolchain, validate = validateStore) {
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
