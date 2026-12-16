import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { iosTestSelectionProfile } from './ios-test-config.mjs';
import { runIosSimulatorCommand, verifyIosTestSimulator } from './ios-test-simulator.mjs';

export const photoDocumentJourney =
  'OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch';
export const photoCatalogJourney =
  'OrotUITests/SavedDocumentNavigationUITests/testImportedCatalogKeepsItsScrollPositionAfterDetailBack';
export const photoCatalogRotationJourney =
  'OrotUITests/SavedDocumentNavigationUITests/testGalleryPhotoThumbnailRecoversAfterRotation';
const catalogJourneys = [photoCatalogJourney, photoCatalogRotationJourney];
const syntheticDocument = 'scripts/ci/fixtures/synthetic-medical-document.png';

/** Admit the catalog only as an isolated Core case; fixture sessions still seed their own asset.
 * Compact and wide follow Core's admission while seeding only their own verified destination. */
export function prepareSelectedMedicalDocumentPhoto(
  profile,
  owner,
  tests,
  { standaloneFixture, duoPhotoValidation, galleryPhotoReceipt, explicitSelection },
) {
  if (galleryPhotoReceipt !== undefined) {
    // Interactive imports are local diagnostics; automated gates always own their seed.
    if (process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true') {
      throw new Error('An operator Photos receipt is only supported in a local diagnostic');
    }
    if (
      !explicitSelection ||
      iosTestSelectionProfile(profile) !== 'core' ||
      tests.length !== 1 ||
      tests[0] !== photoCatalogRotationJourney
    ) {
      throw new Error('An operator Photos receipt requires the single Core Gallery rotation');
    }
    if (verifyIosTestSimulator(owner, profile).state !== 'Booted') {
      throw new Error('Photo fixture requires its booted owned destination');
    }
    const receipt = JSON.parse(readFileSync(galleryPhotoReceipt, 'utf8'));
    const assetSha256 = createHash('sha256').update(readFileSync(syntheticDocument)).digest('hex');
    if (
      receipt?.method !== 'simulator-window-drop' ||
      receipt.simulatorUdid !== owner.udid ||
      receipt.assetSha256 !== assetSha256
    ) {
      throw new Error(
        'Operator Photos receipt does not match the owned device and synthetic document',
      );
    }
    // The operator records preparation; PHPicker, OCR and the pixel checks still verify the imported item.
    console.error(
      JSON.stringify({
        event: 'gallery-operator-photo-receipt-accepted',
        simulatorUdid: owner.udid,
        assetSha256,
      }),
    );
    return;
  }
  const catalog = tests.find((test) => catalogJourneys.includes(test));
  if (catalog) {
    if (iosTestSelectionProfile(profile) !== 'core' || tests.length !== 1)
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
    !(iosTestSelectionProfile(profile) === 'core' && catalogJourneys.includes(identifier))
  )
    return;
  if (verify(owner, profile).state !== 'Booted') {
    throw new Error('Photo fixture requires its booted owned destination');
  }
  // A booted device can still leave CoreSimulator's Photos bridge waiting indefinitely.
  // An unconfirmed seed must stop preparation before XCTest can open the picker.
  run(['addmedia', owner.udid, resolve(syntheticDocument)], {
    timeout: 120_000,
    killSignal: 'SIGKILL',
  });
}
