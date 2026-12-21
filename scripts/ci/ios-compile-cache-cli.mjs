import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finalizeCompileCache, prepareCompileCache } from './ios-compile-cache.mjs';
import {
  buildCompileCacheKey,
  computeCompileCacheFingerprints,
  parseCompileLogMetrics,
  resolveCompileCachePolicy,
} from './ios-compile-cache-fingerprint.mjs';

function runOutput(command, args) {
  return execFileSync(command, args, { encoding: 'utf8' }).trim();
}

/** Observe the pinned Mac host toolchain so cache entries never cross Xcode, SDK, OS, or tool versions. */
function observeToolchain() {
  const xcodeRaw = runOutput('xcodebuild', ['-version']);
  const xcodeVersion = xcodeRaw.match(/^Xcode\s+([^\s]+)/m)?.[1] ?? '';
  const xcodeBuild = xcodeRaw.match(/^Build version\s+([^\s]+)/m)?.[1] ?? '';
  return {
    runnerOs: process.env.RUNNER_OS || process.platform,
    runnerArch: process.env.RUNNER_ARCH || runOutput('uname', ['-m']),
    macosVersion: runOutput('sw_vers', ['-productVersion']),
    developerDir: process.env.DEVELOPER_DIR || '',
    xcodeVersion,
    xcodeBuild,
    sdk: 'iphoneos',
    sdkBuild: runOutput('xcrun', ['--sdk', 'iphoneos', '--show-sdk-build-version']),
    nodeVersion: process.versions.node,
    pnpmVersion: runOutput('pnpm', ['--version']),
    rubyVersion: runOutput('ruby', ['-e', 'print RUBY_VERSION']),
    cocoaPodsVersion: runOutput('pod', ['--version']),
  };
}

function writeOutputs(entries) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(entries).map(([k, v]) => `${k}=${v}`);
  appendFileSync(outputPath, `${lines.join('\n')}\n`);
}

function cachePathForMode(mode) {
  return mode === 'xcode-cas'
    ? 'artifacts/ios-compile/CompilationCache'
    : 'artifacts/ios-compile/DerivedData';
}

function main() {
  const [command, arg] = process.argv.slice(2);
  if (command === 'metrics') {
    const text = arg && existsSync(arg) ? readFileSync(arg, 'utf8') : '';
    const metrics = parseCompileLogMetrics(text);
    console.log(
      `IOS_COMPILE_CACHE metrics cas_hits=${metrics.casHits} cas_misses=${metrics.casMisses} hit_rate_pct=${metrics.hitRatePct ?? 'n/a'} compile_c=${metrics.compileC} compile_swift=${metrics.compileSwift}`,
    );
    writeOutputs({
      cas_hits: metrics.casHits,
      cas_misses: metrics.casMisses,
      hit_rate_pct: metrics.hitRatePct ?? 'n/a',
      compile_c: metrics.compileC,
      compile_swift: metrics.compileSwift,
    });
    return;
  }

  const policy = resolveCompileCachePolicy(process.env.IOS_COMPILE_CACHE);
  if (command === 'fingerprint') {
    if (!policy.enabled) {
      console.log(`IOS_COMPILE_CACHE policy enabled=false mode=off reason=${policy.reason}`);
      writeOutputs({
        cache_enabled: 'false',
        cache_mode: 'off',
        cache_reason: policy.reason,
        cache_key: '',
        cache_path: '',
      });
      return;
    }
    const toolchain = observeToolchain();
    const fingerprints = computeCompileCacheFingerprints();
    const key = buildCompileCacheKey(policy.mode, toolchain, fingerprints);
    const cachePath = cachePathForMode(policy.mode);
    console.log(
      `IOS_COMPILE_CACHE policy enabled=true mode=${policy.mode} key=${key} dep_inputs=${fingerprints.dependencyInputCount}`,
    );
    writeOutputs({
      cache_enabled: 'true',
      cache_mode: policy.mode,
      cache_reason: policy.reason,
      cache_key: key,
      cache_path: cachePath,
      toolchain_json: JSON.stringify(toolchain),
      dependency_fingerprint: fingerprints.dependencyFingerprint,
      generated_fingerprint: fingerprints.generatedInputFingerprint,
      flags_fingerprint: fingerprints.flagsFingerprint,
    });
    return;
  }

  if (command === 'prepare' || command === 'finalize') {
    if (!policy.enabled) return;
    const cachePath = arg || cachePathForMode(policy.mode);
    const expected = {
      mode: policy.mode,
      toolchain: JSON.parse(process.env.IOS_COMPILE_TOOLCHAIN_JSON || '{}'),
      dependencyFingerprint: process.env.IOS_COMPILE_DEP_FINGERPRINT || '',
      generatedInputFingerprint: process.env.IOS_COMPILE_GEN_FINGERPRINT || '',
      flagsFingerprint: process.env.IOS_COMPILE_FLAGS_FINGERPRINT || '',
    };
    const started = Date.now();
    if (command === 'prepare') {
      const result = prepareCompileCache(cachePath, expected);
      const elapsedMs = Date.now() - started;
      console.log(
        `IOS_COMPILE_CACHE prepare mode=${policy.mode} classification=${result.classification} reason=${result.reason} fallback_clean=${result.fallbackClean} files=${result.fileCount ?? 0} bytes=${result.totalBytes ?? 0} validate_ms=${elapsedMs}`,
      );
      writeOutputs({
        cache_hit: String(result.hit),
        cache_classification: result.classification,
        cache_reason: result.reason,
        cache_bytes: result.totalBytes ?? 0,
        cache_file_count: result.fileCount ?? 0,
        validate_ms: elapsedMs,
      });
      return;
    }
    const result = finalizeCompileCache(cachePath, expected);
    const elapsedMs = Date.now() - started;
    console.log(
      `IOS_COMPILE_CACHE finalize mode=${policy.mode} saveable=${result.saveable} reason=${result.reason} files=${result.fileCount ?? 0} bytes=${result.totalBytes ?? 0} finalize_ms=${elapsedMs}`,
    );
    writeOutputs({
      cache_saveable: String(result.saveable),
      cache_save_reason: result.reason,
      cache_bytes: result.totalBytes ?? 0,
      cache_file_count: result.fileCount ?? 0,
      finalize_ms: elapsedMs,
    });
    return;
  }

  throw new Error('Usage: ios-compile-cache-cli.mjs <fingerprint|prepare|finalize|metrics> [path]');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
