const createPackageJestConfig = require('../../jest.package-preset');

module.exports = {
  ...createPackageJestConfig(__dirname),
  moduleNameMapper: {
    '^@orot/domain$': '<rootDir>/../domain/src/index.ts',
    '^@orot/model-runtime$': '<rootDir>/../model-runtime/src/index.ts',
  },
};
