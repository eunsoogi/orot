import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { hashCurrentInputs } from './ios-cache-inputs.mjs';
import { IOS_COMPILE_WORKFLOW, loadCompileInputs } from './ios-compile-inputs.mjs';

export const COMPILE_CACHE_SCHEMA_VERSION = 2;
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
  'apps/mobile/ios/OrotMobile.xcworkspace/xcshareddata/swiftpm/Package.resolved',
  'apps/mobile/ios/OrotMobile.xcodeproj/.spm-injected.json',
  'apps/mobile/ios/ReactNativeSPM',
  'scripts/ci/react-native-autolinking.mjs',
  'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj',
  'vendor/patches',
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

/** Hash official generated SwiftPM and Codegen inputs so drift invalidates the cache. */
export function hashGeneratedInputs(repositoryRoot) {
  const root = resolve(repositoryRoot);
  const hash = createHash('sha256');
  for (const input of [
    'build/generated/autolinking/autolinking.json',
    'build/generated/autolinking/Package.swift',
    'build/xcframeworks/Package.swift',
    'build/xcframeworks/.artifact-stamp',
    'build/xcframeworks/flavored-frameworks.json',
  ]) {
    const file = join(root, 'apps/mobile/ios', input);
    hash.update(input + '\0');
    if (existsSync(file) && lstatSync(file).isFile()) hash.update(readFileSync(file));
    else hash.update('absent');
    hash.update('\0');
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

/** Build the cache key from toolchain, mode, and hashed dependency/flag/generated inputs. */
export function buildCompileCacheKey(mode, toolchain, fingerprints) {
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
  return `orot-ios-compile-${mode}-v${COMPILE_CACHE_SCHEMA_VERSION}-${toolchain.runnerOs}-${toolchain.runnerArch}-${toolchain.xcodeBuild}-${toolchain.sdkBuild}-${identity.slice(0, 24)}`;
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
