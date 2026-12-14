/** Meal photo rendering and capture-time parsing need no protected volume; hosted Core runs them. */
export const mealPhotoCoreTests = [
  'OrotIntegrationTests/MealPhotoProcessorTests/testRendersBoundedCopiesWithoutLocationOrExifAndHashesOriginalBytes',
  'OrotIntegrationTests/MealPhotoProcessorTests/testMissingOrMalformedCaptureTimeIsUnknown',
  'OrotIntegrationTests/MealPhotoProcessorTests/testRejectsEmptyMalformedOversizedUnsupportedAndAnimatedInput',
  'OrotIntegrationTests/MealPhotoImporterTests/testRejectedOriginalsBecomeClosedReasonsAndWriteNoFiles',
  'OrotIntegrationTests/MealPhotoImporterTests/testStorageAndProtectionFailuresMapToTheirOwnStates',
];

/** Protected meal photo files join the separate supported-host protected-store runner. */
export const mealPhotoProtectionTests = [
  'OrotIntegrationTests/RecordingExportIntegrationTests/testMealExportCopiesCurrentCaptureJPEGAndRetiredQueueDiscardsIt',
  'OrotIntegrationTests/MealPhotoFileStoreTests/testStoredPhotoUsesCompleteProtectionAndStaysInDeviceBackup',
  'OrotIntegrationTests/MealPhotoFileStoreTests/testStageRestoreAndCommitMoveBothVariantsTogether',
  'OrotIntegrationTests/MealPhotoFileStoreTests/testReconcileRemovesOrphansAndRestoresRetainedStagedPhotos',
  'OrotIntegrationTests/MealPhotoFileStoreTests/testReconcileContinuesAfterEarlierRetainedPhotoCannotBeRestored',
  'OrotIntegrationTests/MealPhotoFileStoreTests/testStampedCopyFollowsOnlyItsPhotoAndStaysOutOfDeviceBackup',
  'OrotIntegrationTests/MealPhotoFileStoreTests/testKnownWeakerProtectionIsRejected',
  'OrotIntegrationTests/MealPhotoImporterTests/testStoredImportReturnsOnlyIdHashSizeAndCaptureFields',
];
