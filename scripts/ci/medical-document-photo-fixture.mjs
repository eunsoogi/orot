import { resolve } from 'node:path';
import { runIosSimulatorCommand, verifyIosTestSimulator } from './ios-test-simulator.mjs';

export const photoDocumentJourney =
  'OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch';
export const photoCatalogJourney =
  'OrotUITests/SavedDocumentNavigationUITests/testImportedCatalogKeepsItsScrollPositionAfterDetailBack';
export const photoCatalogRotationJourney =
  'OrotUITests/SavedDocumentNavigationUITests/testGalleryPhotoThumbnailRecoversAfterRotation';
const catalogJourneys = [photoCatalogJourney, photoCatalogRotationJourney];

/** Admit the catalog only as an isolated Core case; fixture sessions still seed their own asset. */
export function prepareSelectedMedicalDocumentPhoto(
  profile,
  owner,
  tests,
  { standaloneFixture, duoPhotoValidation },
) {
  const catalog = tests.find((test) => catalogJourneys.includes(test));
  if (catalog) {
    if (profile !== 'core' || tests.length !== 1)
      throw new Error('The populated document catalog requires its own Core run');
    prepareMedicalDocumentPhoto(profile, owner, catalog);
  } else if (profile === 'duo' && duoPhotoValidation) {
    prepareMedicalDocumentPhoto(profile, owner, tests[0]);
  } else if (standaloneFixture && tests.includes(photoDocumentJourney)) {
    prepareMedicalDocumentPhoto(profile, owner, photoDocumentJourney);
  }
}

/** Seed only the owned test Simulator; the production picker still performs the actual selection. */
export function prepareMedicalDocumentPhoto(
  profile,
  owner,
  identifier,
  verify = verifyIosTestSimulator,
  run = runIosSimulatorCommand,
) {
  if (
    identifier !== photoDocumentJourney &&
    !(profile === 'core' && catalogJourneys.includes(identifier))
  )
    return;
  if (verify(owner, profile).state !== 'Booted') {
    throw new Error('Photo fixture requires its booted owned destination');
  }
  // A booted device can still leave CoreSimulator's Photos bridge waiting indefinitely.
  // An unconfirmed seed must stop preparation before XCTest can open the picker.
  run(['addmedia', owner.udid, resolve('scripts/ci/fixtures/synthetic-medical-document.png')], {
    timeout: 120_000,
    killSignal: 'SIGKILL',
  });
}
