'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  buildI18nProxyFooter,
  computeSupportVersion,
  getTestMapDir,
  isKoCatalogFile,
  writeLineMapForFile,
} = require('./test-map-support.cjs');

const repoRoot = path.resolve(__dirname, '../..');
const mobileRoot = path.join(repoRoot, 'apps/mobile');
const babelConfigFile = path.join(mobileRoot, 'babel.config.js');

const presetEnvPath = require.resolve('@babel/preset-env', { paths: [mobileRoot] });
const resolveBabelPlugin = (name) =>
  require.resolve(name, { paths: [mobileRoot, path.dirname(presetEnvPath)] });

const TRANSFORMER_VERSION = crypto
  .createHash('sha256')
  .update(fs.readFileSync(__filename, 'utf8'))
  .update('\0')
  .update(computeSupportVersion())
  .digest('hex')
  .slice(0, 16);

let cachedBabelJest = null;
let cachedLightBabel = null;
let cachedLightBabelWithMaps = null;
let cachedFullBabel = null;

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

function process(sourceText, filename, options) {
  const mapDir = getTestMapDir();
  const mode = selectTransformMode(filename);
  const delegate =
    mode === 'light-babel' ? getLightBabelTransformer(Boolean(mapDir)) : getFullBabelTransformer();
  const result = delegate.process(sourceText, filename, options);
  if (!mapDir) {
    return result;
  }
  const code = typeof result === 'string' ? result : result.code;
  const map = typeof result === 'object' && result !== null ? result.map : null;
  writeLineMapForFile(mapDir, filename, code, map);
  if (isKoCatalogFile(filename)) {
    const wrapped = code + buildI18nProxyFooter();
    return typeof result === 'string' ? wrapped : { ...result, code: wrapped };
  }
  return result;
}

function getCacheKey(sourceText, filename, options) {
  const mapDir = getTestMapDir();
  const mode = selectTransformMode(filename);
  const delegate =
    mode === 'light-babel' ? getLightBabelTransformer(Boolean(mapDir)) : getFullBabelTransformer();
  const baseKey = delegate.getCacheKey(sourceText, filename, options);
  const hash = crypto
    .createHash('sha256')
    .update(TRANSFORMER_VERSION)
    .update('\0')
    .update(mode)
    .update('\0')
    .update(baseKey);
  if (mapDir) {
    // Bind collection cache entries to the map output directory so linemaps are always generated.
    hash.update('\0collect\0').update(mapDir);
  }
  return hash.digest('hex');
}

module.exports = {
  TRANSFORMER_VERSION,
  process,
  getCacheKey,
  selectTransformMode,
};
