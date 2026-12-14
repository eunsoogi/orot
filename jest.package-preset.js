const path = require('node:path');

const mobileRoot = path.join(__dirname, 'apps/mobile');
const mobileConfig = require(path.join(mobileRoot, 'jest.config.js'));
const mobilePresetRoot = path.dirname(
  require.resolve('@react-native/jest-preset', { paths: [mobileRoot] }),
);

/** Packages use the app's transforms but keep their own roots and Node runtime. */
module.exports = function createPackageJestConfig(rootDir) {
  return {
    ...mobileConfig,
    preset: mobilePresetRoot,
    rootDir,
    testEnvironment: 'node',
    testMatch: ['<rootDir>/__tests__/**/*.test.ts'],
    transform: {
      '^.+\\.[jt]sx?$': [
        require.resolve('babel-jest', { paths: [mobileRoot] }),
        { configFile: path.join(mobileRoot, 'babel.config.js') },
      ],
    },
  };
};
