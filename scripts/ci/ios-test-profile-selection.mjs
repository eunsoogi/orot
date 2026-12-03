import { iosTestInventory } from './ios-test-inventory.mjs';
import { isIosHostPreparation } from './ios-test-preparation-contract.mjs';
import { photoDocumentJourney } from './medical-document-photo-fixture.mjs';
import {
  compactLiveVoiceSpeechDiagnostic,
  duoAcceptanceDiagnosticTests,
  materialSwipeReversalTest,
} from './ios-acceptance-diagnostic-inventory.mjs';

const fixtureProfiles = ['fixtures', 'health-import', 'microphone', 'provider-selection'];
// These cases are manually selected diagnostics, never part of a default test inventory.
export const rotationDiagnosticTests = [
  'OrotUITests/TestHostConnectionTests/testSystemBrowserRotationControl',
  'OrotUITests/TestHostConnectionTests/testUIKitCalibrationRotationControl',
];

/** Resolves the destination, fixture guard, and complete explicit Duo ownership. */
export function resolveIosTestProfileSelection(
  profile,
  tests,
  preparationPhase,
  rotationControl,
  rotationCalibration,
  duoPhotoValidation,
  materialSwipeInput,
) {
  // VoiceOver is a simulator-wide setting. Reserve the compact control for its own Core execution.
  if (
    tests.includes(compactLiveVoiceSpeechDiagnostic) &&
    (profile !== 'core' ||
      tests.length !== 1 ||
      preparationPhase !== undefined ||
      materialSwipeInput !== undefined)
  )
    throw new Error('Compact Live VoiceOver requires an explicit single Core diagnostic');
  if (materialSwipeInput !== undefined || tests.includes(materialSwipeReversalTest)) {
    if (
      profile !== 'core' ||
      materialSwipeInput !== 'YES' ||
      tests.length !== 1 ||
      tests[0] !== materialSwipeReversalTest ||
      [preparationPhase, rotationControl, rotationCalibration, duoPhotoValidation].some(
        (flag) => flag !== undefined,
      )
    )
      throw new Error(
        'Material swipe requires its explicit single Core diagnostic and operator input',
      );
    return { fixtureSelection: null, hostPreparation: false, isFixtureProfile: false };
  }
  // The real Photos picker requires a host-seeded synthetic image on one owned Duo.
  if (duoPhotoValidation !== undefined) {
    if (
      profile !== 'duo' ||
      duoPhotoValidation !== 'YES' ||
      preparationPhase !== undefined ||
      rotationControl !== undefined ||
      rotationCalibration !== undefined ||
      tests.length !== 1 ||
      tests[0] !== photoDocumentJourney
    )
      throw new Error('Duo photo validation requires its explicit single journey');
    return { fixtureSelection: 'duo', hostPreparation: false, isFixtureProfile: false };
  }
  const [control, calibration] = rotationDiagnosticTests;
  if (
    preparationPhase === 'rotation-control' ||
    preparationPhase === 'rotation-calibration' ||
    rotationControl !== undefined ||
    rotationCalibration !== undefined ||
    tests.includes(control) ||
    tests.includes(calibration)
  ) {
    const browserRun =
      preparationPhase === 'rotation-control' &&
      rotationControl === 'YES' &&
      rotationCalibration === undefined &&
      tests[0] === control;
    const calibrationRun =
      preparationPhase === 'rotation-calibration' &&
      rotationCalibration === 'YES' &&
      rotationControl === undefined &&
      tests[0] === calibration;
    if (profile !== 'duo' || tests.length !== 1 || (!browserRun && !calibrationRun))
      throw new Error('Rotation control requires its explicit single Duo diagnostic');
    return { fixtureSelection: null, hostPreparation: false, isFixtureProfile: false };
  }
  const hostPreparation = isIosHostPreparation(tests, preparationPhase);
  const isFixtureProfile = fixtureProfiles.includes(profile);
  const profileCandidates = profile === 'duo' ? [...fixtureProfiles, 'duo'] : fixtureProfiles;
  const includesDuoAcceptanceDiagnostic = tests.some((test) =>
    duoAcceptanceDiagnosticTests.includes(test),
  );
  const explicitDuoDiagnostic = profile === 'duo' && includesDuoAcceptanceDiagnostic;
  // A Duo diagnostic may also be fixture-owned; preserve that profile's host-reset admission.
  const existingFixtureAdmission =
    isFixtureProfile && tests.every((test) => iosTestInventory(profile).includes(test));
  if (includesDuoAcceptanceDiagnostic && !explicitDuoDiagnostic && !existingFixtureAdmission)
    throw new Error('Duo acceptance diagnostics require Duo or their existing fixture profile');
  if (explicitDuoDiagnostic && tests.length !== 1)
    throw new Error('Duo acceptance diagnostics require an explicit single journey');
  // Host preparation is an explicit exception; otherwise a partial Duo match must fail closed.
  if (
    profile === 'duo' &&
    !hostPreparation &&
    !explicitDuoDiagnostic &&
    tests.some((test) => !iosTestInventory('duo').includes(test))
  )
    throw new Error('Duo cases require their dedicated host-orchestrated destination');
  if (explicitDuoDiagnostic) {
    // A selected Duo journey may also belong to a fixture inventory; keep its dedicated route independent of that profile's setup guard.
    return { fixtureSelection: null, hostPreparation: false, isFixtureProfile: false };
  }
  const fixtureSelection =
    profileCandidates.includes(profile) &&
    tests.every((test) => iosTestInventory(profile).includes(test))
      ? profile
      : profileCandidates.find((candidate) =>
          tests.some((test) => iosTestInventory(candidate).includes(test)),
        );
  return { fixtureSelection, hostPreparation, isFixtureProfile };
}
