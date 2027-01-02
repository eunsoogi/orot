const path = require('node:path');

const fastTransformer = path.resolve(
  __dirname,
  '../../scripts/jest/fast-transformer.cjs',
);
const testMapEnvironment = path.resolve(
  __dirname,
  '../../scripts/jest/test-map-environment.cjs',
);
const userFeature = name =>
  path.resolve(__dirname, `../../scripts/jest/user-feature-${name}.cjs`);
const assetFileTransformer =
  require.resolve('@react-native/jest-preset/jest/assetFileTransformer.js');

module.exports = {
  preset: '@react-native/jest-preset',
  // Enable lightweight per-test line and translation-key collection only on trusted map runs.
  ...(process.env.OROT_MOBILE_TEST_MAP_DIR
    ? { testEnvironment: testMapEnvironment }
    : {}),
  // Record the screens, actions and texts each test shows, for docs/user-features.md.
  ...(process.env.OROT_USER_FEATURE_DIR
    ? {
        moduleNameMapper: {
          '^react-reconciler$': userFeature('host'),
          '^(?:\\.|.*/i18n)/ko$': userFeature('catalog'),
        },
      }
    : {}),
  // Use bounded multi-core workers by default while keeping explicit --runInBand / --maxWorkers overrides.
  // Leave one core of headroom and allow 15s per test so heavy full-App + SQLite suites do not flake under worker contention.
  maxWorkers: process.env.CI ? '75%' : '50%',
  testTimeout: 15000,
  // Package Jest configs reuse this one with another rootDir, so keep the app mock resolvable.
  setupFilesAfterEnv: [
    ...(process.env.OROT_USER_FEATURE_DIR ? [userFeature('evidence')] : []),
    path.resolve(__dirname, 'test-support/appointmentReminderModuleMock.js'),
    path.resolve(__dirname, 'test-support/navigationGlassViewMock.js'),
    path.resolve(__dirname, 'test-support/navigationMotionMock.js'),
    path.resolve(__dirname, 'test-support/assistantAppearanceFixture.js'),
    path.resolve(__dirname, 'test-support/localDietRepositoryMock.js'),
    path.resolve(__dirname, 'test-support/recordingReviewDataMock.js'),
    path.resolve(__dirname, 'test-support/overseasTransferSelectedMock.js'),
    path.resolve(__dirname, 'test-support/mealRecordSharingMock.js'),
  ],
  transform: {
    // Override the RN preset's exact inherited key as well as covering JSX.
    '^.+\\.(js|ts|tsx)$': fastTransformer,
    '^.+\\.[jt]sx?$': fastTransformer,
    '[/\\\\]scripts[/\\\\]nutrition-reference[/\\\\]database\\.mjs$':
      fastTransformer,
    '^.+\\.(bmp|gif|jpg|jpeg|mp4|png|psd|svg|webp)$': assetFileTransformer,
  },
  transformIgnorePatterns: [
    'node_modules/(?!(?:((jest-)?react-native|@react-native(-community)?|@react-navigation|react-native-screens)/|\\.pnpm/(?:react-native@|@react-native(?:-community)?\\+|@react-navigation\\+|react-native-screens@)[^/]+/node_modules/))',
  ],
};
