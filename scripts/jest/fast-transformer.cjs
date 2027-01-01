'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  buildI18nProxyFooter,
  computeTransformerVersion,
  getTestMapDir,
  isKoCatalogFile,
  isTrackedSourcePath,
  lineMapFilePath,
  toRepoRelativePath,
  writeLineMapForFile,
} = require('./test-map-support.cjs');

const repoRoot = path.resolve(__dirname, '../..');
const mobileRoot = path.join(repoRoot, 'apps/mobile');
const babelConfigFile = path.join(mobileRoot, 'babel.config.js');

const presetEnvPath = require.resolve('@babel/preset-env', { paths: [mobileRoot] });
const resolveBabelPlugin = (name) =>
  require.resolve(name, { paths: [mobileRoot, path.dirname(presetEnvPath)] });

const TRANSFORMER_VERSION = computeTransformerVersion(repoRoot);

let cachedBabelJest = null;
let cachedLightBabel = null;
let cachedLightBabelWithMaps = null;
let cachedFullBabel = null;
let preparedTransform = null;

function loadBabelJest() {
  if (!cachedBabelJest) {
    // Under pnpm's strict layout, babel-jest is a dependency of jest-config rather than a direct
    // dependency of @orot/mobile, so walk from jest -> @jest/core -> jest-config when needed.
    const jestDir = path.dirname(require.resolve('jest/package.json', { paths: [mobileRoot] }));
    const jestCoreDir = path.dirname(
      require.resolve('@jest/core/package.json', { paths: [jestDir] }),
    );
    const jestConfigDir = path.dirname(
      require.resolve('jest-config/package.json', { paths: [jestCoreDir] }),
    );
    const mod = require(
      require.resolve('babel-jest', { paths: [mobileRoot, jestDir, jestCoreDir, jestConfigDir] }),
    );
    cachedBabelJest = mod.default ?? mod;
  }
  return cachedBabelJest;
}

function buildLightBabelConfig(sourceMaps) {
  return {
    babelrc: false,
    configFile: false,
    ...(sourceMaps ? { sourceMaps: true } : {}),
    plugins: [
      resolveBabelPlugin('@babel/plugin-transform-export-namespace-from'),
      [resolveBabelPlugin('@babel/plugin-transform-modules-commonjs'), { allowTopLevelThis: true }],
    ],
    overrides: [
      {
        test: /\.tsx$/,
        plugins: [
          [resolveBabelPlugin('@babel/plugin-transform-typescript'), { isTSX: true }],
          [resolveBabelPlugin('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }],
        ],
      },
      {
        test: /\.ts$/,
        plugins: [[resolveBabelPlugin('@babel/plugin-transform-typescript'), { isTSX: false }]],
      },
    ],
  };
}

function getLightBabelTransformer(withSourceMaps = false) {
  if (withSourceMaps) {
    if (!cachedLightBabelWithMaps) {
      cachedLightBabelWithMaps = loadBabelJest().createTransformer(buildLightBabelConfig(true));
    }
    return cachedLightBabelWithMaps;
  }
  if (!cachedLightBabel) {
    // Jest runs on Node 22+, so project TS/TSX modules only need TypeScript stripping,
    // automatic JSX, CommonJS module transforms, and babel-jest's built-in jest-hoist,
    // skipping @react-native/babel-preset's Hermes/ES5 downleveling plugins while
    // preserving exact Babel CommonJS export and spy/mock semantics.
    cachedLightBabel = loadBabelJest().createTransformer(buildLightBabelConfig(false));
  }
  return cachedLightBabel;
}

function getFullBabelTransformer() {
  if (!cachedFullBabel) {
    // Keep apps/mobile/babel.config.js for JS/Flow/node_modules (React Native, LangChain)
    // so production Metro/Babel config and RN codegen/mock contracts stay untouched.
    cachedFullBabel = loadBabelJest().createTransformer({
      configFile: babelConfigFile,
    });
  }
  return cachedFullBabel;
}

function isProjectTypeScriptFile(filename) {
  if (!filename.endsWith('.ts') && !filename.endsWith('.tsx')) {
    return false;
  }
  const normalized = filename.replace(/\\/g, '/');
  return !normalized.includes('/node_modules/');
}

function selectTransformMode(filename) {
  return isProjectTypeScriptFile(filename) ? 'light-babel' : 'full-babel';
}

function transformerFor(mode, withMaps) {
  return mode === 'light-babel' ? getLightBabelTransformer(withMaps) : getFullBabelTransformer();
}

function lineMapCacheDir(mapDir) {
  return mapDir && globalThis.process.env.OROT_JEST_MAP_CACHE_DIR;
}

function trackedMapPath(filename, cacheDir) {
  const relPath = toRepoRelativePath(filename);
  return cacheDir && isTrackedSourcePath(relPath) ? relPath : null;
}

function hasCachedLineMap(file) {
  try {
    const map = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (
      Array.isArray(map.lineStarts) &&
      Array.isArray(map.origLines) &&
      map.lineStarts.length > 0 &&
      map.lineStarts.length === map.origLines.length
    );
  } catch {
    return false;
  }
}

function cacheKey(delegate, sourceText, filename, options, mode, mapDir, sharedMaps) {
  const hash = crypto
    .createHash('sha256')
    .update(TRANSFORMER_VERSION)
    .update('\0')
    .update(mode)
    .update('\0')
    .update(delegate.getCacheKey(sourceText, filename, options));
  if (sharedMaps) hash.update('\0main-map-v1');
  else if (mapDir) hash.update('\0collect\0').update(mapDir);
  return hash.digest('hex');
}

/** Keep sidecars outside the per-run artifact directory, keyed like compiled code. */
function supplyLineMap(delegate, sourceText, filename, options, output, mapDir, cached, key) {
  if (fs.existsSync(output)) return;
  if (!hasCachedLineMap(cached)) {
    const result = delegate.process(sourceText, filename, options);
    const code = typeof result === 'string' ? result : result.code;
    const map = typeof result === 'object' && result !== null ? result.map : null;
    writeLineMapForFile(mapDir, filename, code, map, cached);
    preparedTransform = { key, result };
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  // The checkout and RUNNER_TEMP can be on different filesystems.
  const temp = output + '.' + globalThis.process.pid;
  fs.copyFileSync(cached, temp);
  fs.renameSync(temp, output);
}

function process(sourceText, filename, options) {
  const mapDir = getTestMapDir();
  const mode = selectTransformMode(filename);
  const delegate = transformerFor(mode, Boolean(mapDir));
  const cacheDir = lineMapCacheDir(mapDir);
  const prepared = preparedTransform;
  preparedTransform = null;
  const result =
    cacheDir &&
    prepared?.key === cacheKey(delegate, sourceText, filename, options, mode, mapDir, true)
      ? prepared.result
      : delegate.process(sourceText, filename, options);
  if (!mapDir) return result;
  const code = typeof result === 'string' ? result : result.code;
  const map = typeof result === 'object' && result !== null ? result.map : null;
  if (!trackedMapPath(filename, cacheDir)) writeLineMapForFile(mapDir, filename, code, map);
  if (isKoCatalogFile(filename)) {
    const wrapped = code + buildI18nProxyFooter();
    return typeof result === 'string' ? wrapped : { ...result, code: wrapped };
  }
  return result;
}

function getCacheKey(sourceText, filename, options) {
  const mapDir = getTestMapDir();
  const mode = selectTransformMode(filename);
  const delegate = transformerFor(mode, Boolean(mapDir));
  const cacheDir = lineMapCacheDir(mapDir);
  const key = cacheKey(delegate, sourceText, filename, options, mode, mapDir, Boolean(cacheDir));
  // Jest skips process() on a hit. Materialize the exact matching sidecar before that decision.
  preparedTransform = null;
  const relPath = trackedMapPath(filename, cacheDir);
  if (relPath) {
    const output = lineMapFilePath(mapDir, relPath);
    const cached = path.join(cacheDir, key + '.json');
    supplyLineMap(delegate, sourceText, filename, options, output, mapDir, cached, key);
  }
  return key;
}

module.exports = {
  TRANSFORMER_VERSION,
  process,
  getCacheKey,
  selectTransformMode,
};
