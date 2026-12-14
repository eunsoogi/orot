const path = require('node:path');
const createPackageJestConfig = require('../../jest.package-preset');

module.exports = {
  ...createPackageJestConfig(__dirname),
  modulePaths: [path.resolve(__dirname, '../../apps/mobile/node_modules')],
};
