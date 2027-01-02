'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  buildCompiledToOriginalLineMap,
  buildI18nProxyFooter,
  computeLineStarts,
  writeJsonAtomic,
} = require('./test-map-support.cjs');

const CACHE_ENTRY_VERSION = 1;
// Matches @jest/transform@29.7.0 ScriptTransformer.js CACHE_VERSION. If a Jest upgrade
// changes its layout or version constant, lookups fail closed to null and regenerate.
const JEST_TRANSFORM_CACHE_VERSION = '1';

let cachedJestMeta = null;

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function countSourceLines(text) {
  let count = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

/** Resolve Jest's internal transform cache metadata under pnpm's strict layout once. */
function loadJestTransformMeta(mobileRoot) {
  if (cachedJestMeta) return cachedJestMeta;
  const jestDir = path.dirname(require.resolve('jest/package.json', { paths: [mobileRoot] }));
  const jestCoreDir = path.dirname(
    require.resolve('@jest/core/package.json', { paths: [jestDir] }),
  );
  const jestRuntimeDir = path.dirname(
    require.resolve('jest-runtime/package.json', { paths: [jestCoreDir] }),
  );
  const searchPaths = [mobileRoot, jestDir, jestCoreDir, jestRuntimeDir];
  const transformPkg = require(
    require.resolve('@jest/transform/package.json', { paths: searchPaths }),
  );
  const hasteMod = require(require.resolve('jest-haste-map', { paths: searchPaths }));
  cachedJestMeta = {
    transformVersion: String(transformPkg.version),
    HasteMap: hasteMod.default ?? hasteMod,
  };
  return cachedJestMeta;
}

/** Compute the exact ScriptTransformer code cache path for the current key and config. */
function resolveJestCompiledCachePath(filename, key, options, mobileRoot) {
  try {
    const config = options && options.config;
    if (!config || config.cache === false || !config.cacheDirectory || !config.id) return null;
    if (typeof config.cacheDirectory !== 'string' || typeof config.id !== 'string') return null;
    const { transformVersion, HasteMap } = loadJestTransformMeta(mobileRoot);
    const HasteMapClass =
      config.haste && config.haste.hasteMapModulePath ? HasteMap.getStatic(config) : HasteMap;
    const baseCacheDir = HasteMapClass.getCacheFilePath(
      config.cacheDirectory,
      `jest-transform-cache-${config.id}`,
      transformVersion,
    );
    const jestKey = crypto
      .createHash('sha1')
      .update(key)
      .update(JEST_TRANSFORM_CACHE_VERSION)
      .digest('hex')
      .substring(0, 32);
    const prefix = path.basename(filename, path.extname(filename)).replace(/\W/g, '');
    return path.join(baseCacheDir, jestKey[0] + jestKey[1], `${prefix}_${jestKey}`);
  } catch {
    return null;
  }
}

/** Mirror ScriptTransformer.readCodeCacheFile: require the 32-char SHA-1 prefix and newline. */
function readJestCachedCompiledCode(cacheFilePath) {
  if (!cacheFilePath) return null;
  try {
    const raw = fs.readFileSync(cacheFilePath, 'utf8');
    if (raw.length < 33 || raw.charCodeAt(32) !== 10) return null;
    const expected = raw.substring(0, 32);
    const code = raw.substring(33);
    const actual = crypto.createHash('sha1').update(code).digest('hex').substring(0, 32);
    return actual === expected ? code : null;
  } catch {
    return null;
  }
}

function computeLineMapDigest(entry) {
  return sha256(
    JSON.stringify({
      version: CACHE_ENTRY_VERSION,
      key: entry.key,
      relPath: entry.relPath,
      sourceSha256: entry.sourceSha256,
      compiledSha256: entry.compiledSha256,
      lineStarts: entry.lineStarts,
      origLines: entry.origLines,
    }),
  );
}

/** Validate structural invariants of both arrays before trusting cached offsets or lines. */
function isValidLineTable(lineStarts, origLines, sourceLineCount) {
  if (
    !Array.isArray(lineStarts) ||
    !Array.isArray(origLines) ||
    lineStarts.length === 0 ||
    lineStarts.length !== origLines.length ||
    lineStarts[0] !== 0
  ) {
    return false;
  }
  for (let i = 0; i < lineStarts.length; i += 1) {
    const start = lineStarts[i];
    if (!Number.isInteger(start) || start < 0) return false;
    if (i > 0 && start <= lineStarts[i - 1]) return false;
    const orig = origLines[i];
    if (!Number.isInteger(orig) || orig < 1 || orig > sourceLineCount) return false;
  }
  return true;
}

/**
 * Confirm lineStarts exactly match the compiled code stored in Jest's cache.
 * For apps/mobile/src/i18n/ko.ts, Jest stores code + proxy footer while the line table
 * maps the pre-footer compiled output, so require the footer suffix and strip it first.
 */
function hasMatchingLineStarts(lineStarts, compiledCode, isKoCatalog) {
  let codeForLines = compiledCode;
  if (isKoCatalog) {
    const footer = buildI18nProxyFooter();
    if (!compiledCode.endsWith(footer)) return false;
    codeForLines = compiledCode.slice(0, -footer.length);
  }
  const expected = computeLineStarts(codeForLines);
  if (expected.length !== lineStarts.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    if (expected[i] !== lineStarts[i]) return false;
  }
  return true;
}

/** Return the stripped { lineStarts, origLines } table only when every integrity check passes. */
function readVerifiedCachedLineMap(ctx) {
  const { cachedPath, key, relPath, sourceText, compiledCode, isKoCatalog } = ctx;
  if (typeof compiledCode !== 'string') return null;
  let entry;
  try {
    entry = JSON.parse(fs.readFileSync(cachedPath, 'utf8'));
  } catch {
    return null;
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (
    entry.version !== CACHE_ENTRY_VERSION ||
    entry.key !== key ||
    entry.relPath !== relPath ||
    entry.sourceSha256 !== sha256(sourceText) ||
    entry.compiledSha256 !== sha256(compiledCode) ||
    typeof entry.digest !== 'string'
  ) {
    return null;
  }
  if (!isValidLineTable(entry.lineStarts, entry.origLines, countSourceLines(sourceText))) {
    return null;
  }
  if (!hasMatchingLineStarts(entry.lineStarts, compiledCode, isKoCatalog)) return null;
  if (entry.digest !== computeLineMapDigest(entry)) return null;
  return { lineStarts: entry.lineStarts, origLines: entry.origLines };
}

function writeOutputLineMap(outputPath, table) {
  writeJsonAtomic(outputPath, { lineStarts: table.lineStarts, origLines: table.origLines });
}

/** Write the signed cache envelope and the consumer-format { lineStarts, origLines } output. */
function writeVerifiedLineMap(ctx) {
  const { cachedPath, outputPath, key, relPath, sourceText, code, compiledCode, sourceMap } = ctx;
  const table = buildCompiledToOriginalLineMap(sourceMap, code);
  const envelope = {
    version: CACHE_ENTRY_VERSION,
    key,
    relPath,
    sourceSha256: sha256(sourceText),
    compiledSha256: sha256(compiledCode),
    lineStarts: table.lineStarts,
    origLines: table.origLines,
  };
  envelope.digest = computeLineMapDigest(envelope);
  writeJsonAtomic(cachedPath, envelope);
  writeOutputLineMap(outputPath, table);
}

/** Remove a Jest code cache file whose valid SHA-1 body disagrees with fresh compilation. */
function evictMismatchedJestCodeCache(cacheFilePath) {
  try {
    if (cacheFilePath) fs.unlinkSync(cacheFilePath);
  } catch {
    // Ignore races when another worker removed or replaced the file.
  }
}

module.exports = {
  CACHE_ENTRY_VERSION,
  computeLineMapDigest,
  evictMismatchedJestCodeCache,
  readJestCachedCompiledCode,
  readVerifiedCachedLineMap,
  resolveJestCompiledCachePath,
  writeOutputLineMap,
  writeVerifiedLineMap,
};
