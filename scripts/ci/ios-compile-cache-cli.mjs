import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finalizeCompileCache, prepareCompileCache } from './ios-compile-cache.mjs';
import {
  buildCompileCacheKeys,
  compileCacheSaveDecision,
  computeCompileCacheFingerprints,
  isOutgrownCompileCache,
  parseCompileLogMetrics,
  resolveCompileCachePolicy,
} from './ios-compile-cache-fingerprint.mjs';

function runOutput(command, args) {
  return execFileSync(command, args, { encoding: 'utf8' }).trim();
}

/** Observe the pinned Mac host toolchain so a cache is never used by another Xcode, SDK or architecture. */
function observeToolchain() {
  const xcodeRaw = runOutput('xcodebuild', ['-version']);
  const xcodeBuild = xcodeRaw.match(/^Build version\s+([^\s]+)/m)?.[1] ?? '';
  return {
    runnerOs: process.env.RUNNER_OS || process.platform,
    runnerArch: process.env.RUNNER_ARCH || runOutput('uname', ['-m']),
    developerDir: process.env.DEVELOPER_DIR || '',
    xcodeBuild,
    sdkBuild: runOutput('xcrun', ['--sdk', 'iphoneos', '--show-sdk-build-version']),
  };
}

function writeOutputs(entries) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(entries).map(([k, v]) => `${k}=${v}`);
  appendFileSync(outputPath, `${lines.join('\n')}\n`);
}

const CACHE_PATH = 'artifacts/ios-compile/CompilationCache';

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
    const { prefix, key } = buildCompileCacheKeys(policy.mode, toolchain, fingerprints);
    console.log(
      `IOS_COMPILE_CACHE policy enabled=true mode=${policy.mode} key=${key} dep_inputs=${fingerprints.dependencyInputCount}`,
    );
    writeOutputs({
      cache_enabled: 'true',
      cache_mode: policy.mode,
      cache_reason: policy.reason,
      cache_key: key,
      cache_prefix: prefix,
      cache_path: CACHE_PATH,
      toolchain_json: JSON.stringify(toolchain),
    });
    return;
  }

  if (command === 'prepare' || command === 'finalize') {
    if (!policy.enabled) return;
    const cachePath = arg || CACHE_PATH;
    const expected = {
      mode: policy.mode,
      toolchain: JSON.parse(process.env.IOS_COMPILE_TOOLCHAIN_JSON || '{}'),
    };
    const started = Date.now();
    if (command === 'prepare') {
      const result = prepareCompileCache(cachePath, expected);
      const matchedKey = process.env.IOS_COMPILE_CACHE_MATCHED_KEY || '';
      const exact = matchedKey === process.env.IOS_COMPILE_CACHE_KEY;
      if (result.hit) result.classification = exact ? 'exact' : 'older';
      if (result.hit && isOutgrownCompileCache({ ...result, exact, ref: process.env.GITHUB_REF })) {
        rmSync(cachePath, { recursive: true, force: true });
        result.classification = 'invalidated';
        result.reason = 'outgrown';
        result.fallbackClean = true;
      }
      const elapsedMs = Date.now() - started;
      console.log(
        `IOS_COMPILE_CACHE prepare mode=${policy.mode} classification=${result.classification} reason=${result.reason} fallback_clean=${result.fallbackClean} matched_key=${matchedKey || 'none'} files=${result.fileCount ?? 0} bytes=${result.totalBytes ?? 0} validate_ms=${elapsedMs}`,
      );
      writeOutputs({
        cache_classification: result.classification,
        cache_reason: result.reason,
        cache_bytes: result.totalBytes ?? 0,
        cache_file_count: result.fileCount ?? 0,
        validate_ms: elapsedMs,
      });
      return;
    }
    const hitRate = process.env.IOS_COMPILE_CACHE_HIT_RATE;
    const decision = compileCacheSaveDecision({
      classification: process.env.IOS_COMPILE_CACHE_CLASSIFICATION,
      hitRatePct: hitRate ? Number(hitRate) : NaN,
      ref: process.env.GITHUB_REF,
    });
    const result = decision.save
      ? finalizeCompileCache(cachePath, expected)
      : { saveable: false, reason: decision.reason };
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
