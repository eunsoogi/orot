const path = require('node:path');

const fastTransformer = path.resolve(
  __dirname,
  '../../scripts/jest/fast-transformer.cjs',
);
const assetFileTransformer =
  require.resolve('@react-native/jest-preset/jest/assetFileTransformer.js');

module.exports = {
  preset: '@react-native/jest-preset',
  // Use bounded multi-core workers by default while keeping explicit --runInBand / --maxWorkers overrides.
  // Leave one core of headroom and allow 15s per test so heavy full-App + SQLite suites do not flake under worker contention.
  maxWorkers: process.env.CI ? '75%' : '50%',
  testTimeout: 15000,
  // Package Jest configs reuse this one with another rootDir, so keep the app mock resolvable.
  setupFilesAfterEnv: [
    path.resolve(__dirname, 'test-support/appointmentReminderModuleMock.js'),
    path.resolve(__dirname, 'test-support/navigationGlassViewMock.js'),
    path.resolve(__dirname, 'test-support/navigationMotionMock.js'),
    path.resolve(__dirname, 'test-support/assistantAppearanceFixture.js'),
    path.resolve(__dirname, 'test-support/localDietRepositoryMock.js'),
    path.resolve(__dirname, 'test-support/recordingReviewDataMock.js'),
  ],
  transform: {
    '^.+\\.[jt]sx?$': fastTransformer,
    '[/\\\\]scripts[/\\\\]nutrition-reference[/\\\\]database\\.mjs$':
      fastTransformer,
    '^.+\\.(bmp|gif|jpg|jpeg|mp4|png|psd|svg|webp)$': assetFileTransformer,
  },
  transformIgnorePatterns: [
    'node_modules/(?!(?:((jest-)?react-native|@react-native(-community)?|@react-navigation|react-native-screens|react-native-chart-kit)/|\\.pnpm/(?:react-native@|@react-native(?:-community)?\\+|@react-navigation\\+|react-native-screens@|react-native-chart-kit@)[^/]+/node_modules/))',
  ],
};
