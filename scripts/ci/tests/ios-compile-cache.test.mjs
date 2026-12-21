import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  COMPILE_CACHE_MANIFEST,
  finalizeCompileCache,
  prepareCompileCache,
} from '../ios-compile-cache.mjs';
import {
  buildCompileCacheKey,
  computeCompileCacheFingerprints,
  parseCompileLogMetrics,
  resolveCompileCachePolicy,
} from '../ios-compile-cache-fingerprint.mjs';

const TOOLCHAIN = {
  runnerOs: 'macOS',
  runnerArch: 'ARM64',
  macosVersion: '27.0.1',
  developerDir: '/Applications/Xcode_27.2.app/Contents/Developer',
  xcodeVersion: '27.2',
  xcodeBuild: '27B52',
  sdk: 'iphoneos',
  sdkBuild: '24B8118',
  nodeVersion: '22.23.2',
  pnpmVersion: '12.3.4',
  rubyVersion: '4.0.7',
  cocoaPodsVersion: '1.17.0',
};

const EXPECTED = (mode = 'xcode-cas', overrides = {}) => ({
  mode,
  toolchain: { ...TOOLCHAIN, ...(overrides.toolchain ?? {}) },
  dependencyFingerprint: overrides.dependencyFingerprint ?? 'a'.repeat(64),
  generatedInputFingerprint: overrides.generatedInputFingerprint ?? 'b'.repeat(64),
  flagsFingerprint: overrides.flagsFingerprint ?? 'c'.repeat(64),
});

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'orot-compile-cache-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function seedTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
}

test('disable switch and mode resolution fail safe to clean build on off or unknown values', () => {
  for (const value of ['off', 'OFF', 'false', '0', 'disabled', 'none', 'clean']) {
    assert.deepEqual(resolveCompileCachePolicy(value), {
      enabled: false,
      mode: 'off',
      reason: 'cache-disabled',
    });
  }
  assert.equal(resolveCompileCachePolicy('xcode-cas').mode, 'xcode-cas');
  assert.equal(resolveCompileCachePolicy('dep-products').mode, 'dep-products');
  assert.deepEqual(resolveCompileCachePolicy('unexpected-mode'), {
    enabled: false,
    mode: 'off',
    reason: 'unknown-cache-mode',
  });
});

test('cold cache miss returns miss without failing', () => {
  withTempDir((dir) => {
    const result = prepareCompileCache(join(dir, 'CompilationCache'), EXPECTED('xcode-cas'));
    assert.equal(result.hit, false);
    assert.equal(result.classification, 'miss');
    assert.equal(result.reason, 'cache_absent');
  });
});

test('warm xcode-cas cache finalizes and validates as a hit', () => {
  withTempDir((dir) => {
    const cacheRoot = join(dir, 'CompilationCache');
    seedTree(cacheRoot, { 'cas/v1/obj-a': 'object-bytes', 'cas/v1/obj-b': 'swiftmodule-bytes' });
    const saved = finalizeCompileCache(cacheRoot, EXPECTED('xcode-cas'));
    assert.equal(saved.saveable, true);
    assert.equal(saved.fileCount, 2);

    const prepared = prepareCompileCache(cacheRoot, EXPECTED('xcode-cas'));
    assert.equal(prepared.hit, true);
    assert.equal(prepared.classification, 'hit');
    assert.equal(prepared.reason, 'validated');
  });
});

test('dep-products prunes app intermediates and app bundle while preserving Pods products', () => {
  withTempDir((dir) => {
    const dd = join(dir, 'DerivedData');
    seedTree(dd, {
      'Build/Intermediates.noindex/Pods.build/Release-iphoneos/React.build/a.o': 'pod-obj',
      'Build/Products/Release-iphoneos/React/libReact.a': 'pod-lib',
      'Build/Intermediates.noindex/OrotMobile.build/Release-iphoneos/App.o': 'app-obj',
      'Build/Products/Release-iphoneos/Orot.app/Orot': 'app-bin',
      'Logs/Build/log.xcactivitylog': 'log',
      'Index.noindex/data': 'index',
    });
    const saved = finalizeCompileCache(dd, EXPECTED('dep-products'));
    assert.equal(saved.saveable, true);
    assert.equal(saved.fileCount, 2);
    assert.equal(existsSync(join(dd, 'Build/Intermediates.noindex/OrotMobile.build')), false);
    assert.equal(existsSync(join(dd, 'Build/Products/Release-iphoneos/Orot.app')), false);
    assert.equal(existsSync(join(dd, 'Build/Products/Release-iphoneos/React/libReact.a')), true);

    // Warm hit validates and guarantees app sources must recompile (so #3839 errors still fail).
    const prepared = prepareCompileCache(dd, EXPECTED('dep-products'));
    assert.equal(prepared.hit, true);
    assert.equal(existsSync(join(dd, 'Build/Intermediates.noindex/OrotMobile.build')), false);
  });
});

test('incompatible toolchain, dependency, generated input, or flags invalidate cleanly', () => {
  const cases = [
    { toolchain: { xcodeBuild: '27B99' } },
    { toolchain: { sdkBuild: '24B9999' } },
    { toolchain: { macosVersion: '27.1.0' } },
    { dependencyFingerprint: 'f'.repeat(64) },
    { generatedInputFingerprint: 'e'.repeat(64) },
    { flagsFingerprint: 'd'.repeat(64) },
  ];
  for (const override of cases) {
    withTempDir((dir) => {
      const cacheRoot = join(dir, 'CompilationCache');
      seedTree(cacheRoot, { 'cas/obj': 'data' });
      finalizeCompileCache(cacheRoot, EXPECTED('xcode-cas'));
      const result = prepareCompileCache(cacheRoot, EXPECTED('xcode-cas', override));
      assert.equal(result.hit, false);
      assert.equal(result.reason, 'manifest_incompatible');
      assert.equal(result.fallbackClean, true);
      assert.equal(existsSync(cacheRoot), false);
    });
  }
});

test('corrupted manifest or damaged payload falls back cleanly to a clean build', () => {
  withTempDir((dir) => {
    const cacheRoot = join(dir, 'CompilationCache');
    seedTree(cacheRoot, { 'cas/obj': 'valid-bytes' });
    finalizeCompileCache(cacheRoot, EXPECTED('xcode-cas'));
    writeFileSync(join(cacheRoot, COMPILE_CACHE_MANIFEST), '{not-json');
    const badManifest = prepareCompileCache(cacheRoot, EXPECTED('xcode-cas'));
    assert.equal(badManifest.hit, false);
    assert.equal(badManifest.reason, 'manifest_corrupted');
    assert.equal(existsSync(cacheRoot), false);

    seedTree(cacheRoot, { 'cas/obj': 'valid-bytes' });
    finalizeCompileCache(cacheRoot, EXPECTED('xcode-cas'));
    writeFileSync(join(cacheRoot, 'cas/obj'), 'truncated');
    const damagedPayload = prepareCompileCache(cacheRoot, EXPECTED('xcode-cas'));
    assert.equal(damagedPayload.hit, false);
    assert.equal(damagedPayload.reason, 'payload_corrupted');
    assert.equal(existsSync(cacheRoot), false);
  });
});

test('forbidden signing material, user databases, and escaping symlinks are rejected', () => {
  for (const forbidden of ['profile.mobileprovision', 'cert.p12', 'user.sqlite', 'Orot.app/Orot']) {
    withTempDir((dir) => {
      const cacheRoot = join(dir, 'CompilationCache');
      seedTree(cacheRoot, { 'cas/obj': 'ok', [forbidden]: 'secret' });
      assert.equal(
        finalizeCompileCache(cacheRoot, EXPECTED('xcode-cas')).reason,
        'forbidden_artifact_present',
      );
    });
  }
  withTempDir((dir) => {
    const cacheRoot = join(dir, 'CompilationCache');
    seedTree(cacheRoot, { 'cas/obj': 'ok' });
    symlinkSync('/etc/hosts', join(cacheRoot, 'cas/link'));
    assert.equal(
      finalizeCompileCache(cacheRoot, EXPECTED('xcode-cas')).reason,
      'unsafe_symlink_present',
    );
  });
});

test('cache size budget refuses oversized caches to protect repository cache pressure', () => {
  withTempDir((dir) => {
    const cacheRoot = join(dir, 'CompilationCache');
    seedTree(cacheRoot, { 'cas/big': 'x'.repeat(2048) });
    assert.equal(
      finalizeCompileCache(cacheRoot, EXPECTED('xcode-cas'), { maxBytes: 1024 }).reason,
      'cache_exceeds_budget',
    );
  });
});

test('dependency fingerprint invalidates on lockfile edits and stays stable across Swift edits', () => {
  const base = computeCompileCacheFingerprints(process.cwd());
  const modifiedLock = computeCompileCacheFingerprints(process.cwd(), (path) => {
    const buf = readFileSync(path);
    return path.endsWith('Podfile.lock') ? Buffer.concat([buf, Buffer.from('\n# bump')]) : buf;
  });
  assert.notEqual(base.dependencyFingerprint, modifiedLock.dependencyFingerprint);

  const modifiedSwift = computeCompileCacheFingerprints(process.cwd(), (path) => {
    const buf = readFileSync(path);
    return path.endsWith('MealPhotoDayPreview.swift')
      ? Buffer.concat([buf, Buffer.from('\n// app edit')])
      : buf;
  });
  assert.equal(base.dependencyFingerprint, modifiedSwift.dependencyFingerprint);
  assert.notEqual(
    buildCompileCacheKey('xcode-cas', TOOLCHAIN, base),
    buildCompileCacheKey('dep-products', TOOLCHAIN, base),
  );
});

test('compile log metrics extract CAS hit rate and compile task counts', () => {
  const sample = [
    'remark: compilation cache hit for foo.o',
    'remark: compilation cache hit for bar.o',
    'remark: compilation cache miss for app.o',
    'CompileC /tmp/a.o a.m',
    'SwiftCompile normal arm64 App.swift',
  ].join('\n');
  assert.deepEqual(parseCompileLogMetrics(sample), {
    casHits: 2,
    casMisses: 1,
    hitRatePct: 66.7,
    compileC: 1,
    compileSwift: 1,
  });
});
