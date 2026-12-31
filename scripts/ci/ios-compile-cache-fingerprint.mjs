import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { hashCurrentInputs } from './ios-cache-inputs.mjs';
import { IOS_COMPILE_WORKFLOW, loadCompileInputs } from './ios-compile-inputs.mjs';

export const COMPILE_CACHE_SCHEMA_VERSION = 1;
export const DEFAULT_COMPILE_CACHE_MODE = 'xcode-cas';

const DISABLED_VALUES = new Set(['off', 'false', '0', 'disabled', 'none', 'clean']);
// Only Xcode compilation caching (xcode-cas) qualified under the <=6m hosted benchmark bar.
const ENABLED_MODES = new Set(['xcode-cas']);

// Dependency inputs exclude app Swift/ObjC sources so app-only edits can hit the dependency cache.
const BASE_DEPENDENCY_PATHS = [
  '.npmrc',
  '.nvmrc',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'apps/mobile/package.json',
  'apps/mobile/app.json',
  'apps/mobile/ios/Podfile',
  'apps/mobile/ios/Podfile.lock',
  'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj',
  'vendor/patches',
  'vendor/onnxruntime-swift-package-manager',
];

const FLAG_AND_SCRIPT_PATHS = [
  'scripts/ci/compile-ios-app.sh',
  'scripts/ci/ios-compile-cache.mjs',
  'scripts/ci/ios-compile-cache-fingerprint.mjs',
  'scripts/ci/ios-compile-cache-cli.mjs',
  IOS_COMPILE_WORKFLOW,
  '.github/actions/ios-native-toolchain/action.yml',
  '.github/actions/ios-platform-dependencies/action.yml',
];

/** Resolve the disable switch and cache mode; unknown values fail safe to a clean build. */
export function resolveCompileCachePolicy(rawValue = '', defaultMode = DEFAULT_COMPILE_CACHE_MODE) {
  const normalized = typeof rawValue === 'string' ? rawValue.trim().toLowerCase() : '';
  const selected = normalized || defaultMode;
  if (DISABLED_VALUES.has(selected))
    return { enabled: false, mode: 'off', reason: 'cache-disabled' };
  if (ENABLED_MODES.has(selected)) return { enabled: true, mode: selected, reason: 'enabled' };
  return { enabled: false, mode: 'off', reason: 'unknown-cache-mode' };
}

/** Hash Pods Manifest.lock and generated Codegen outputs so generated-input drift invalidates the cache. */
export function hashGeneratedInputs(repositoryRoot) {
  const root = resolve(repositoryRoot);
  const hash = createHash('sha256');
  const manifestLock = join(root, 'apps/mobile/ios/Pods/Manifest.lock');
  if (existsSync(manifestLock) && lstatSync(manifestLock).isFile()) {
    hash.update('Pods/Manifest.lock\0');
    hash.update(readFileSync(manifestLock));
    hash.update('\0');
  } else {
    hash.update('Pods/Manifest.lock:absent\0');
  }
  const codegenDir = join(root, 'apps/mobile/ios/build/generated/ios');
  if (existsSync(codegenDir) && lstatSync(codegenDir).isDirectory()) {
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) files.push(full);
      }
    };
    walk(codegenDir);
    files.sort();
    for (const file of files) {
      hash.update(relative(codegenDir, file).split(sep).join('/'));
      hash.update('\0');
      hash.update(readFileSync(file));
      hash.update('\0');
    }
  } else {
    hash.update('codegen:absent\0');
  }
  return hash.digest('hex');
}

/** Compute dependency, build-flag, and generated-input fingerprints for the device compile cache. */
export function computeCompileCacheFingerprints(
  repositoryRoot = process.cwd(),
  readInput = readFileSync,
) {
  const root = resolve(repositoryRoot);
  const compileInputs = loadCompileInputs(root);
  const depPaths = new Set(BASE_DEPENDENCY_PATHS);
  if (existsSync(join(root, 'apps/mobile/react-native.config.js'))) {
    depPaths.add('apps/mobile/react-native.config.js');
  }
  for (const prefix of compileInputs.localSwiftPackageSources ?? []) depPaths.add(prefix);
  for (const scriptInput of compileInputs.scriptInputs ?? []) depPaths.add(scriptInput);
  const dependency = hashCurrentInputs(root, [...depPaths], {}, false, readInput);
  const flags = hashCurrentInputs(root, FLAG_AND_SCRIPT_PATHS, {}, false, readInput);
  const generated = hashGeneratedInputs(root);
  return {
    dependencyFingerprint: dependency.fingerprint,
    dependencyInputCount: dependency.count,
    flagsFingerprint: flags.fingerprint,
    generatedInputFingerprint: generated,
  };
}

/**
 * Build the cache key from toolchain, mode, and hashed dependency/flag/generated inputs.
 * The prefix names the exact Xcode and SDK, so an older cache found by it is always of the same compiler.
 */
export function buildCompileCacheKeys(mode, toolchain, fingerprints) {
  const identity = createHash('sha256')
    .update(
      JSON.stringify({
        schemaVersion: COMPILE_CACHE_SCHEMA_VERSION,
        mode,
        toolchain,
        dependencyFingerprint: fingerprints.dependencyFingerprint,
        generatedInputFingerprint: fingerprints.generatedInputFingerprint,
        flagsFingerprint: fingerprints.flagsFingerprint,
      }),
    )
    .digest('hex');
  const parts = [
    toolchain.runnerOs,
    toolchain.runnerArch,
    toolchain.xcodeBuild,
    toolchain.sdkBuild,
  ];
  if (!parts.every((part) => /^[A-Za-z0-9]+$/.test(part ?? '')))
    throw new Error('The compile cache needs a complete toolchain identity');
  const prefix = `orot-ios-compile-${mode}-v${COMPILE_CACHE_SCHEMA_VERSION}-${parts.join('-')}-`;
  return { prefix, key: prefix + identity.slice(0, 24) };
}

// A cache made from an older one also keeps entries that no build needs any more. Past this size `main`
// starts without one, so the next stored cache holds one build again and stays under the size budget.
const MAX_OLDER_CACHE_BYTES = 1_600_000_000;
// Under this share of hits a pull request changed a dependency that many files use. It then stores a cache
// of its own, so that its next push does not compile all of that again.
const SUFFICIENT_HIT_RATE_PCT = 90;

/** An outgrown older cache is replaced on `main` only. Pull requests keep using it until then. */
export function isOutgrownCompileCache({ exact, totalBytes, ref }) {
  return !exact && ref === 'refs/heads/main' && totalBytes > MAX_OLDER_CACHE_BYTES;
}

/** `main` stores every new key. A pull request stores one only when no stored cache served it well. */
export function compileCacheSaveDecision({ classification, hitRatePct, ref }) {
  if (classification === 'exact') return { save: false, reason: 'already_stored' };
  if (
    classification === 'older' &&
    ref !== 'refs/heads/main' &&
    hitRatePct >= SUFFICIENT_HIT_RATE_PCT
  )
    return { save: false, reason: 'older_cache_sufficed' };
  return { save: true, reason: 'new_cache' };
}

/** Extract cache hit/miss remarks and compile task counts from an xcodebuild log. */
export function parseCompileLogMetrics(logText) {
  const casHits = (logText.match(/cache hit/gi) ?? []).length;
  const casMisses = (logText.match(/cache miss/gi) ?? []).length;
  const compileC = (logText.match(/^CompileC\s/gm) ?? []).length;
  const compileSwift = (logText.match(/^(?:SwiftCompile|CompileSwiftSources)\s/gm) ?? []).length;
  const totalCas = casHits + casMisses;
  const hitRatePct = totalCas > 0 ? Number(((casHits / totalCas) * 100).toFixed(1)) : null;
  return { casHits, casMisses, hitRatePct, compileC, compileSwift };
}
