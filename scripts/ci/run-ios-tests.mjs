import { environmentForRunner } from './ios-test-reminder-diagnostic.mjs';
import { notificationPermissionProbeLogPredicate } from './ios-test-trigger-class-diagnostic.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { iosTestConfig, iosTestSelectionProfile, speechJourneyTests } from './ios-test-config.mjs';
import { backupTests, iosTestInventory } from './ios-test-inventory.mjs';
import { resolveIosTestProfileSelection } from './ios-test-profile-selection.mjs';
import { verifyIosTestSimulator } from './ios-test-simulator.mjs';
import { iosTestResourceSampler } from './ios-test-resources.mjs';
import { startIosSpeechDiagnostics } from './ios-speech-diagnostics.mjs';
import { startIosSimulatorLifecycleDiagnosticsForUiTests } from './ios-simulator-lifecycle-runner.mjs';
import { authDiagnosticTest, startIosAuthDiagnostics } from './ios-auth-diagnostics.mjs';
import { fixtureIsolationTests } from './fixture-isolation-test-phases.mjs';
import { recordingPersistenceTests } from './recording-persistence-test-phases.mjs';
import { statePersistenceTests, statePersistencePhases } from './state-persistence-test-phases.mjs';
import { verifySharedPersistenceSelection } from './shared-persistence-test-phases.mjs';
import {
  encounterReviewPersistenceTests,
  verifyEncounterReviewPhaseSelection,
} from './encounter-review-persistence-test-phases.mjs';
import { iosTestXcodeArguments } from './ios-test-xcode-arguments.mjs';
import { prepareSelectedMedicalDocumentPhoto } from './medical-document-photo-fixture.mjs';
import { verifySystemAppearanceSelection } from './run-ios-system-appearance-test.mjs';

const [profile, runFile, ownerFile, results, ...selected] = process.argv.slice(2);
if (!results)
  throw new Error(
    'Usage: run-ios-tests.mjs <profile> <xctestrun> <owner-file> <xcresult> [test-identifiers]',
  );
const spec = iosTestConfig(profile);
// The owned destination is verified for the requested profile. Compact and wide then reuse
// every Core selection rule, so only Core's admitted cases and host phases can run there.
const selectionProfile = iosTestSelectionProfile(profile);
const owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
if (verifyIosTestSimulator(owner, profile).state !== 'Booted')
  throw new Error('iOS tests require their booted owned simulator');
if (!existsSync(runFile) || existsSync(results))
  throw new Error('Missing products or existing integration results');
const tests = selected.length
  ? selected
  : iosTestInventory(profile, process.env.OROT_IOS_TEST_SUITE ?? 'all');
const backupSelection = tests.some((test) => test.includes('/BackupPersistenceUITests/'));
const { fixtureSelection, hostPreparation, isFixtureProfile } = resolveIosTestProfileSelection(
  selectionProfile,
  tests,
  process.env.OROT_IOS_TEST_PHASE,
  process.env.TEST_RUNNER_OROT_ROTATION_CONTROL,
  process.env.TEST_RUNNER_OROT_ROTATION_CALIBRATION,
  process.env.TEST_RUNNER_OROT_DUO_PHOTO_VALIDATION,
);
const fixtureSession = /^[a-f0-9-]{36}$/i.test(
  process.env.TEST_RUNNER_OROT_IOS_FIXTURE_SESSION ?? '',
);
verifySystemAppearanceSelection(selectionProfile, tests, fixtureSession, process.env);
const sharedPersistence = process.env.OROT_IOS_SHARED_PERSISTENCE_PHASE !== undefined;
if (tests.some((test) => encounterReviewPersistenceTests.includes(test)))
  verifyEncounterReviewPhaseSelection(selectionProfile, tests, process.env);
if (sharedPersistence) verifySharedPersistenceSelection(selectionProfile, tests, process.env);
if (!sharedPersistence && tests.some((test) => statePersistenceTests.includes(test))) {
  const index = statePersistencePhases.indexOf(process.env.OROT_IOS_STATE_PHASE);
  if (
    selectionProfile !== 'core' ||
    tests.length !== 1 ||
    index < 0 ||
    tests[0] !== statePersistenceTests[index] ||
    !process.env.TEST_RUNNER_OROT_STATE_FIXTURE ||
    !process.env.TEST_RUNNER_OROT_STATE_MEMORY_FIXTURE ||
    (index > 0 && !process.env.TEST_RUNNER_OROT_STATE_PREVIOUS_PIDS)
  )
    throw new Error(
      'State persistence requires its host-orchestrated fresh-install and new-process phases',
    );
}
if (!sharedPersistence && tests.some((test) => recordingPersistenceTests.includes(test))) {
  const phase = process.env.OROT_IOS_RECORDING_PHASE;
  const expected =
    phase === 'seed'
      ? recordingPersistenceTests[0]
      : phase === 'read'
        ? recordingPersistenceTests[1]
        : null;
  if (
    selectionProfile !== 'core' ||
    tests.length !== 1 ||
    tests[0] !== expected ||
    (phase === 'read' && !process.env.TEST_RUNNER_OROT_RECORDING_BASELINE)
  )
    throw new Error('Recording persistence requires its host-orchestrated new-process phases');
}
if (tests.some((test) => fixtureIsolationTests.includes(test))) {
  const phase = process.env.OROT_IOS_FIXTURE_PHASE;
  const expected =
    phase === 'seed'
      ? fixtureIsolationTests[0]
      : phase === 'verify'
        ? fixtureIsolationTests[1]
        : null;
  if (
    selectionProfile !== 'core' ||
    tests.length !== 1 ||
    tests[0] !== expected ||
    !process.env.TEST_RUNNER_OROT_FIXTURE_TOKEN ||
    (phase === 'verify' && !process.env.TEST_RUNNER_OROT_FIXTURE_BASELINE)
  )
    throw new Error(
      'Fixture isolation requires its host-orchestrated contamination and reset phases',
    );
}
if (tests.some((test) => speechJourneyTests.includes(test))) {
  const phase = process.env.OROT_IOS_SPEECH_PHASE;
  const expected =
    phase === 'ui' ? speechJourneyTests[0] : phase === 'readback' ? speechJourneyTests[1] : null;
  if (
    profile !== 'speech' ||
    tests.length !== 1 ||
    tests[0] !== expected ||
    (phase === 'readback' && !process.env.TEST_RUNNER_OROT_SPEECH_BASELINE)
  )
    throw new Error('Speech UI and persistence require their host-orchestrated new-process phases');
}
if (
  (profile === 'backup' &&
    !hostPreparation &&
    (fixtureSession
      ? !selected.length ||
        new Set(tests).size !== tests.length ||
        tests.some((test) => !backupTests.slice(0, 3).includes(test))
      : tests.length !== 1 || !iosTestInventory('backup').includes(tests[0]))) ||
  (backupSelection && profile !== 'backup')
)
  throw new Error(
    'Backup cases require isolated host-orchestrated phases on the backup destination',
  );
if (
  (isFixtureProfile &&
    !hostPreparation &&
    (!selected.length ||
      new Set(tests).size !== tests.length ||
      (!fixtureSession && selected.length !== 1) ||
      tests.some((test) => !iosTestInventory(profile).includes(test)))) ||
  (fixtureSelection && profile !== fixtureSelection)
)
  throw new Error('Fresh fixture cases require their dedicated host-orchestrated destination');
if (
  (profile === 'local-model' &&
    (selected.length !== 1 || !iosTestInventory(profile).includes(tests[0]))) ||
  (tests.some((test) => iosTestInventory('local-model').includes(test)) &&
    profile !== 'local-model')
)
  throw new Error('Local model cases require their isolated corpus and process phases');
if (
  tests.some(
    (test) =>
      !new RegExp(
        `^(${spec.integrationTarget}|${spec.uiTarget})/[A-Za-z0-9_]+/[A-Za-z0-9_]+$`,
      ).test(test),
  )
)
  throw new Error('Invalid integration test selection');
// Different targets have separate sandboxes, so the host must verify one before scheduling the other.
if (new Set(tests.map((test) => test.split('/')[0])).size !== 1)
  throw new Error('iOS and UI targets require separate verified invocations');
// A single destination and worker avoid test-runner clones and retries concealing the first result.
// Boot sampling already records host processes; do not block XCTest startup on a duplicate ps query.
prepareSelectedMedicalDocumentPhoto(profile, owner, tests, {
  standaloneFixture: isFixtureProfile && !fixtureSession,
  galleryPhotoReceipt: process.env.OROT_IOS_GALLERY_PHOTO_RECEIPT,
  explicitSelection: selected.length === 1,
  duoPhotoValidation: process.env.TEST_RUNNER_OROT_DUO_PHOTO_VALIDATION === 'YES',
});
const stopSampling = await iosTestResourceSampler(resolve(results) + '.resources.jsonl', {
  skipInitialProcessSnapshot: true,
  skipDuringProcessSnapshot: true,
});
const stopDiagnostics =
  profile === 'speech' && tests.some((test) => test.includes('/SpeechAssetPreparationTests/'))
    ? startIosSpeechDiagnostics(owner.udid, resolve(results) + '.speech-system.log')
    : async () => {};
const stopAuthDiagnostics =
  profile === 'provider-selection' && tests.includes(authDiagnosticTest)
    ? startIosAuthDiagnostics(owner.udid, resolve(results) + '.auth.jsonl')
    : async () => {};
const invocationId = process.env.TEST_RUNNER_OROT_IOS_TEST_INVOCATION ?? randomUUID();
const stopLifecycleDiagnostics = await startIosSimulatorLifecycleDiagnosticsForUiTests({
  udid: owner.udid,
  path: resolve(results) + '.lifecycle.log',
  invocationId,
  profile,
  tests,
  uiTarget: spec.uiTarget,
});
const started = Date.now();
let testStageSucceeded = false;
let testExitCode = null;
try {
  const outcome = spawn(
    'xcodebuild',
    iosTestXcodeArguments({ runFile, results, udid: owner.udid, tests }),
    {
      stdio: 'inherit',
      // Xcode forwards this public prefix to the runner, including its automatic restart after a crash.
      env: environmentForRunner(selectionProfile, tests, invocationId),
    },
  );
  const status = await new Promise((resolveStatus, reject) => {
    outcome.once('error', reject);
    outcome.once('exit', (code, signal) => resolveStatus(signal ? 1 : (code ?? 1)));
  });
  testExitCode = status;
  testStageSucceeded = status === 0;
  await stopLifecycleDiagnostics({ testExitCode: status });
  await stopDiagnostics();
  await stopAuthDiagnostics();
  const permissionProbe = notificationPermissionProbeLogPredicate(
    selectionProfile,
    tests,
    process.env,
  );
  if (status !== 0 || permissionProbe) {
    const diagnostic = spawnSync(
      'xcrun',
      [
        'simctl',
        'spawn',
        owner.udid,
        'log',
        'show',
        '--style',
        'compact',
        '--last',
        permissionProbe ? `${Math.ceil((Date.now() - started) / 1000) + 15}s` : '5m',
        '--predicate',
        permissionProbe ??
          'process == "Orot" AND (subsystem == "com.facebook.react.log" OR eventMessage CONTAINS "OROT_SPEECH")',
      ],
      { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 },
    );
    writeFileSync(
      resolve(results) + '.app.log',
      [
        diagnostic.stdout ?? '',
        diagnostic.stderr ?? '',
        diagnostic.error ? 'Diagnostic unavailable: ' + String(diagnostic.error) : '',
      ].join('\n'),
    );
  }
  console.log(`IOS_TEST_STAGE elapsed_ms=${Date.now() - started} exit=${status}`);
  process.exitCode = status;
} finally {
  await stopLifecycleDiagnostics({ testExitCode });
  await stopDiagnostics();
  await stopAuthDiagnostics();
  // Xcode success needs no extra host process scan; keep the final process snapshot when it fails.
  await stopSampling({ skipFinalProcessSnapshot: testStageSucceeded });
}
