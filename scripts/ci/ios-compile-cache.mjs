import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { COMPILE_CACHE_SCHEMA_VERSION } from './ios-compile-cache-fingerprint.mjs';

export const COMPILE_CACHE_MANIFEST = '.orot-ios-compile-cache.json';
export const MAX_CACHE_BYTES = 2_500_000_000;

const SHA256_RE = /^[a-f0-9]{64}$/;

// Never cache app products, signing material, user databases, or completed-check receipts.
const FORBIDDEN_PATH_PATTERNS = [
  /(?:^|\/)Orot\.app(?:\/|$)/,
  /(?:^|\/)OrotMobile\.build(?:\/|$)/,
  /\.mobileprovision$/i,
  /\.p12$/i,
  /\.cer$/i,
  /\.keychain(?:-db)?$/i,
  /\.sqlite3?$/i,
  /\.realm$/i,
];

const NARROW_PRUNE_RELATIVE_PATHS = [
  'Build/Intermediates.noindex/OrotMobile.build',
  'Build/Products/Release-iphoneos/Orot.app',
  'Index.noindex',
  'Logs',
  'TextIndex',
  'ModuleCache.noindex',
  'info.plist',
];

/** Walk a cache directory, enforce symlink/forbidden-artifact guards, and compute an integrity digest. */
export function scanCacheTree(cacheRoot) {
  const root = resolve(cacheRoot);
  const hash = createHash('sha256');
  const entries = [];
  let totalBytes = 0;

  const visit = (current) => {
    for (const dirent of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, dirent.name);
      const rel = relative(root, full).split(sep).join('/');
      if (rel === COMPILE_CACHE_MANIFEST) continue;
      if (FORBIDDEN_PATH_PATTERNS.some((pattern) => pattern.test(rel))) {
        return { ok: false, reason: 'forbidden_artifact_present', offendingPath: rel };
      }
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) {
        const linkTarget = readlinkSync(full);
        const relTarget = relative(root, resolve(dirname(full), linkTarget));
        if (relTarget.startsWith('..') || isAbsolute(relTarget)) {
          return { ok: false, reason: 'unsafe_symlink_present', offendingPath: rel };
        }
        entries.push(`symlink:${rel}\0${linkTarget}`);
        continue;
      }
      if (stat.isDirectory()) {
        const sub = visit(full);
        if (!sub.ok) return sub;
      } else if (stat.isFile()) {
        totalBytes += stat.size;
        entries.push(`${rel}\0${stat.size}`);
      }
    }
    return { ok: true };
  };

  const walked = visit(root);
  if (!walked.ok) return walked;
  entries.sort();
  for (const line of entries) {
    hash.update(line);
    hash.update('\n');
  }
  return { ok: true, fileCount: entries.length, totalBytes, integritySha256: hash.digest('hex') };
}

/** Remove app-specific intermediates, app bundle, and noisy index/log trees before saving dep-products. */
export function pruneNarrowDependencyProducts(derivedDataRoot) {
  const root = resolve(derivedDataRoot);
  for (const rel of NARROW_PRUNE_RELATIVE_PATHS) {
    const target = join(root, rel);
    if (existsSync(target)) rmSync(target, { recursive: true, force: true });
  }
}

const cleanCacheRoot = (root) => existsSync(root) && rmSync(root, { recursive: true, force: true });
const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function toolchainMatches(actual, expected) {
  if (!isRecord(actual) || !isRecord(expected)) return false;
  const expectedKeys = Object.keys(expected).sort();
  const actualKeys = Object.keys(actual).sort();
  return (
    expectedKeys.join(',') === actualKeys.join(',') &&
    expectedKeys.every((k) => actual[k] === expected[k])
  );
}

function invalidate(root, reason) {
  cleanCacheRoot(root);
  return { hit: false, classification: 'invalidated', reason, fallbackClean: true };
}

/** Validate a restored cache directory; any missing, incompatible, or damaged state falls back cleanly. */
export function prepareCompileCache(cacheRoot, expected) {
  const root = resolve(cacheRoot);
  if (!existsSync(root)) {
    return { hit: false, classification: 'miss', reason: 'cache_absent', fallbackClean: false };
  }
  const rootStat = lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory())
    return invalidate(root, 'unsafe_cache_path');
  const manifestPath = join(root, COMPILE_CACHE_MANIFEST);
  if (!existsSync(manifestPath)) {
    const empty = readdirSync(root).length === 0;
    cleanCacheRoot(root);
    return {
      hit: false,
      classification: empty ? 'miss' : 'invalidated',
      reason: empty ? 'cache_empty' : 'manifest_missing',
      fallbackClean: !empty,
    };
  }
  const manifestStat = lstatSync(manifestPath);
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile())
    return invalidate(root, 'manifest_unsafe');
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    return invalidate(root, 'manifest_corrupted');
  }
  const compatible =
    isRecord(manifest) &&
    manifest.schemaVersion === COMPILE_CACHE_SCHEMA_VERSION &&
    manifest.mode === expected.mode &&
    toolchainMatches(manifest.toolchain, expected.toolchain) &&
    manifest.dependencyFingerprint === expected.dependencyFingerprint &&
    manifest.generatedInputFingerprint === expected.generatedInputFingerprint &&
    manifest.flagsFingerprint === expected.flagsFingerprint &&
    isRecord(manifest.payload) &&
    SHA256_RE.test(manifest.payload.integritySha256 ?? '') &&
    Number.isSafeInteger(manifest.payload.fileCount) &&
    manifest.payload.fileCount > 0 &&
    Number.isSafeInteger(manifest.payload.totalBytes) &&
    manifest.payload.totalBytes > 0;
  if (!compatible) return invalidate(root, 'manifest_incompatible');
  const scan = scanCacheTree(root);
  if (!scan.ok) return invalidate(root, scan.reason);
  if (
    scan.fileCount !== manifest.payload.fileCount ||
    scan.totalBytes !== manifest.payload.totalBytes ||
    scan.integritySha256 !== manifest.payload.integritySha256
  ) {
    return invalidate(root, 'payload_corrupted');
  }
  if (expected.mode === 'dep-products') pruneNarrowDependencyProducts(root);
  return {
    hit: true,
    classification: 'hit',
    reason: 'validated',
    fallbackClean: false,
    fileCount: scan.fileCount,
    totalBytes: scan.totalBytes,
  };
}

/** Prune (if narrow dep-products), verify guards & size budget, and atomically write the manifest. */
export function finalizeCompileCache(cacheRoot, expected, { maxBytes = MAX_CACHE_BYTES } = {}) {
  const root = resolve(cacheRoot);
  if (!existsSync(root) || lstatSync(root).isSymbolicLink() || !lstatSync(root).isDirectory()) {
    return { saveable: false, reason: 'cache_root_missing' };
  }
  if (expected.mode === 'dep-products') pruneNarrowDependencyProducts(root);
  const scan = scanCacheTree(root);
  if (!scan.ok) return { saveable: false, reason: scan.reason };
  if (scan.fileCount === 0 || scan.totalBytes === 0)
    return { saveable: false, reason: 'cache_empty' };
  if (scan.totalBytes > maxBytes) {
    return { saveable: false, reason: 'cache_exceeds_budget', totalBytes: scan.totalBytes };
  }
  const manifest = {
    schemaVersion: COMPILE_CACHE_SCHEMA_VERSION,
    mode: expected.mode,
    toolchain: expected.toolchain,
    dependencyFingerprint: expected.dependencyFingerprint,
    generatedInputFingerprint: expected.generatedInputFingerprint,
    flagsFingerprint: expected.flagsFingerprint,
    payload: {
      fileCount: scan.fileCount,
      totalBytes: scan.totalBytes,
      integritySha256: scan.integritySha256,
    },
  };
  const manifestPath = join(root, COMPILE_CACHE_MANIFEST);
  const tempPath = `${manifestPath}.tmp-${process.pid}`;
  writeFileSync(tempPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  renameSync(tempPath, manifestPath);
  return { saveable: true, reason: 'written', ...manifest.payload };
}
