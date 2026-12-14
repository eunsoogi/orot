const path = require('node:path');

const mobileRoot = path.join(__dirname, 'apps/mobile');
const mobileConfig = require(path.join(mobileRoot, 'jest.config.js'));
const fastTransformer = path.join(__dirname, 'scripts/jest/fast-transformer.cjs');
const mobilePresetRoot = path.dirname(
  require.resolve('@react-native/jest-preset', { paths: [mobileRoot] }),
);

/** Packages share the fast Jest transformer while keeping their own roots and Node runtime. */
module.exports = function createPackageJestConfig(rootDir) {
  return {
    ...mobileConfig,
    preset: mobilePresetRoot,
    rootDir,
    maxWorkers: '50%',
    testEnvironment: 'node',
    testMatch: ['<rootDir>/__tests__/**/*.test.ts'],
    transform: {
      '^.+\\.[jt]sx?$': fastTransformer,
    },
  };
};
