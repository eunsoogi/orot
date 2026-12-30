const createPackageJestConfig = require('../../jest.package-preset');

// Only the hand-started evaluation commands use this configuration; automatic runs have no eval tests.
module.exports = createPackageJestConfig(__dirname);
