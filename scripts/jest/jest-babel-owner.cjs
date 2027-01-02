'use strict';

const path = require('node:path');
const { createRequire } = require('node:module');

/** Use the running Jest configuration's declared transformer and compiler graph.
 * The React Native preset can own a different babel-jest dependency. Under pnpm's
 * isolated layout, a root-first search can select that incompatible transformer. */
function resolveJestBabelOwner(mobileRoot) {
  const mobileRequire = createRequire(path.join(mobileRoot, 'package.json'));
  const jestRequire = createRequire(mobileRequire.resolve('jest/package.json'));
  const coreRequire = createRequire(jestRequire.resolve('@jest/core/package.json'));
  const configRequire = createRequire(coreRequire.resolve('jest-config/package.json'));
  return {
    mobileRequire,
    configRequire,
    transformRequire: mobileRequire,
  };
}

/** Resolve the same compiler that React Native's default Metro config actually owns. */
function resolveMetroBabelOwner(mobileRoot) {
  const mobileRequire = createRequire(path.join(mobileRoot, 'package.json'));
  const { transformer } = mobileRequire('./metro.config.js');
  return createRequire(transformer.babelTransformerPath);
}

module.exports = { resolveJestBabelOwner, resolveMetroBabelOwner };
