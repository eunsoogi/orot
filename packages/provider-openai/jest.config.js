const createPackageJestConfig = require('../../jest.package-preset');

module.exports = {
  ...createPackageJestConfig(__dirname),
  moduleNameMapper: {
    '^@orot/model-runtime$': '<rootDir>/../model-runtime/src/index.ts',
  },
};
