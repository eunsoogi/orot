// iOS test products are separate when configuration, flags or runtime contracts differ.
// The hosted xcode-27 label can change its default app between image releases; select one named bundle.
export const iosXcodeVersion = '27.2';
export const iosSimulatorSdk = '27.2';
export const iosXcodeDeveloperDirectory = '/Applications/Xcode_27.2.app/Contents/Developer';

// Viewport profiles run the Core inventory on the narrowest and widest supported iPhones.
// They own only their destination; product, inventory and selection rules stay Core's.
const coreViewportDevices = {
  compact: 'com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation',
  wide: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max',
};
export const iosCoreViewportProfiles = Object.freeze(Object.keys(coreViewportDevices));

/** Name the profile whose inventory and selection checks apply; destinations stay per profile. */
export function iosTestSelectionProfile(profile) {
  return iosCoreViewportProfiles.includes(profile) ? 'core' : profile;
}

/** Split a runner argument into its own destination config and the profile whose checks apply.
 * Callers verify Simulator ownership with the destination and admit tests with the selection profile. */
export function resolveIosTestRunProfile(destination) {
  return {
    spec: iosTestConfig(destination),
    selectionProfile: iosTestSelectionProfile(destination),
  };
}

export function iosTestConfig(profile) {
  const common = {
    scheme: 'OrotTests',
    entry: 'e2e/testEntry.tsx',
    sdk: iosSimulatorSdk,
    xcode: iosXcodeVersion,
    architecture: 'arm64',
    integrationTarget: 'OrotIntegrationTests',
    uiTarget: 'OrotUITests',
    appName: 'Orot.app',
    compilerFlags: '$(inherited) -DOROT_TESTS -DOROT_SPEECH_TRANSCRIPTION_SIMULATOR_TEST',
    preprocessorFlags: '$(inherited) OROT_TESTS=1',
    // Only the three guarded owner-fixture translation units consume this setting.
    // OPTypes also includes <sqlite3.h>; use the same SQLCipher header as the pod.
    nativeCacheTestFlags:
      '-DOP_SQLITE_USE_SQLCIPHER=1 -I"$(SRCROOT)/../node_modules/@op-engineering/op-sqlite/cpp/sqlcipher"',
    testability: 'YES',
  };
  if (profile === 'duo') {
    // Duo requires a newer runtime than ordinary iPhones, not a newer build SDK.
    // Keep this opt-in destination out of the existing hosted cohorts.
    return {
      ...common,
      profile,
      configuration: 'Release',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-27-1',
      runtimeBuild: null,
      device: 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo',
    };
  }
  if (['core', 'backup', 'fixtures', 'local-model'].includes(profile)) {
    return {
      ...common,
      profile,
      configuration: 'Release',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-27-0',
      runtimeBuild: null,
      device: 'com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro',
    };
  }
  if (iosCoreViewportProfiles.includes(profile)) {
    // Same runtime and Release product as Core; only the device type differs.
    return {
      ...common,
      profile,
      configuration: 'Release',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-27-0',
      runtimeBuild: null,
      device: coreViewportDevices[profile],
    };
  }
  if (profile === 'speech') {
    return {
      ...common,
      profile,
      configuration: 'Release',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-26-2',
      runtimeBuild: '23C54',
      device: 'com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation',
    };
  }
  if (['provider-data', 'health-import', 'microphone', 'provider-selection'].includes(profile)) {
    return {
      ...common,
      profile,
      configuration: 'Debug',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-27-0',
      runtimeBuild: null,
      device: 'com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro',
    };
  }
  throw new Error('Unknown integration test profile: ' + profile);
}

export function iosTestBuildSpec(profile) {
  const execution = iosTestConfig(profile);
  // iOS products use one generic entry and identical test-only flags. Release
  // UI and Speech can share that exact product; Debug dependencies remain separate.
  const build = Object.fromEntries(
    Object.entries(execution).filter(
      ([name]) => !['profile', 'runtime', 'runtimeBuild', 'device'].includes(name),
    ),
  );
  return {
    ...build,
    // An opt-in Duo product must not change existing artifact compatibility or hosted scheduling.
    productProfile:
      profile === 'duo'
        ? 'ios-test-duo'
        : execution.configuration === 'Release'
          ? 'ios-test-release'
          : 'ios-test-debug',
    signing: { allowed: 'YES', identity: '-', team: 'OROTSIM000' },
    compatibleExecutions:
      profile === 'duo'
        ? ['duo']
        : execution.configuration === 'Release'
          ? ['core', 'speech', 'backup', 'fixtures', 'local-model', ...iosCoreViewportProfiles]
          : ['provider-data', 'health-import', 'microphone', 'provider-selection'],
  };
}

export const speechJourneyTests = [
  'OrotUITests/AutomaticTranscriptionUITests/testScreenStopReachesSavedDraft',
  'OrotIntegrationTests/AutomaticSpeechPersistenceTests/testSavedSpeechFieldsSurviveNewProcessWithoutRecognition',
];

export const representativeSpeechTests = [
  'OrotIntegrationTests/SpeechIntegrationTests/testMedicationFixture',
  'OrotIntegrationTests/SpeechIntegrationTests/testNumberFixture',
  'OrotIntegrationTests/SpeechIntegrationTests/testNegationFixture',
  'OrotIntegrationTests/SpeechIntegrationTests/testInvalidLanguageFailsBeforeRequestingSpeechServices',
  'OrotIntegrationTests/SpeechIntegrationTests/testMissingAudioFailsBeforeRequestingSpeechServices',
  'OrotIntegrationTests/SpeechCancellationTests/testProductionDeadlineCancellationPropagatesAndCancelsWorker',
  ...speechJourneyTests,
];
