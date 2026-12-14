'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '../..');
const mobileRoot = path.join(repoRoot, 'apps/mobile');
const babelConfigFile = path.join(mobileRoot, 'babel.config.js');

const presetEnvPath = require.resolve('@babel/preset-env', { paths: [mobileRoot] });
const resolveBabelPlugin = (name) =>
  require.resolve(name, { paths: [mobileRoot, path.dirname(presetEnvPath)] });

const TRANSFORMER_VERSION = crypto
  .createHash('sha256')
  .update(fs.readFileSync(__filename, 'utf8'))
  .digest('hex')
  .slice(0, 16);

let cachedBabelJest = null;
let cachedLightBabel = null;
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

function getLightBabelTransformer() {
  if (!cachedLightBabel) {
    // Jest runs on Node 22+, so project TS/TSX modules only need TypeScript stripping,
    // automatic JSX, CommonJS module transforms, and babel-jest's built-in jest-hoist,
    // skipping @react-native/babel-preset's Hermes/ES5 downleveling plugins while
    // preserving exact Babel CommonJS export and spy/mock semantics.
    cachedLightBabel = loadBabelJest().createTransformer({
      babelrc: false,
      configFile: false,
      plugins: [
        resolveBabelPlugin('@babel/plugin-transform-export-namespace-from'),
        [
          resolveBabelPlugin('@babel/plugin-transform-modules-commonjs'),
          { allowTopLevelThis: true },
        ],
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
    });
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
  const delegate =
    selectTransformMode(filename) === 'light-babel'
      ? getLightBabelTransformer()
      : getFullBabelTransformer();
  return delegate.process(sourceText, filename, options);
}

function getCacheKey(sourceText, filename, options) {
  const mode = selectTransformMode(filename);
  const delegate = mode === 'light-babel' ? getLightBabelTransformer() : getFullBabelTransformer();
  const baseKey = delegate.getCacheKey(sourceText, filename, options);
  return crypto
    .createHash('sha256')
    .update(TRANSFORMER_VERSION)
    .update('\0')
    .update(mode)
    .update('\0')
    .update(baseKey)
    .digest('hex');
}

module.exports = {
  process,
  getCacheKey,
  selectTransformMode,
};
