export {
  DIRECT_FILE_READER_HELPERS,
  discoverDirectFileReaderTests,
  isMobileTestPath,
  listMobileTestFiles,
  resolveActiveDirectFileReaders,
} from './mobile-direct-reader-discovery.mjs';

/**
 * Full verified inventory of mobile tests that read files directly from disk or
 * through direct-reader helpers (29 fs-reading tests (including dual readers) + 11 helper-only tests = 40).
 * Shadow selection finds these tests by scanning the tree on every run; this reviewed list
 * makes a new or removed reader visible in the pull request that causes it.
 */
export const VERIFIED_DIRECT_FILE_READER_INVENTORY = [
  { path: 'apps/mobile/__tests__/visitNativeTestContracts.test.tsx', kind: 'fs-read' },
  { path: 'apps/mobile/e2e/__tests__/LeaseProbeOverlay.test.js', kind: 'fs-read' },
  {
    path: 'apps/mobile/e2e/__tests__/routeResponsivenessObservation.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/aiFeatures/integration/__tests__/coldConversationComposition.sqlite.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/aiFeatures/integration/__tests__/displayOnlySourceHelpers.test.ts',
    kind: 'fs-read+helper',
  },
  {
    path: 'apps/mobile/src/aiFeatures/integration/__tests__/typedRememberEveryModel.sqlite.test.ts',
    kind: 'fs-read',
  },
  { path: 'apps/mobile/src/appEntry/__tests__/coldOverviewNames.test.ts', kind: 'fs-read' },
  {
    path: 'apps/mobile/src/assistantAppearance/__tests__/StartupDefaultStoredDataRestore.test.tsx',
    kind: 'helper',
  },
  { path: 'apps/mobile/src/calendar/__tests__/calendarBridge.test.ts', kind: 'fs-read' },
  {
    path: 'apps/mobile/src/calendar/__tests__/scheduleTimelineNativeLockContract.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/conversationTools/__tests__/closedAnswerViews.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/conversationTools/__tests__/recordingReviewWire.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/conversationTools/__tests__/refusedToolBoundCoverage.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/conversationTools/__tests__/repeatedRefusedToolsRecordings.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/conversationTools/__tests__/toolFreeModelSteps.test.ts',
    kind: 'fs-read+helper',
  },
  {
    path: 'apps/mobile/src/conversationTools/__tests__/toolListBuilders.test.ts',
    kind: 'fs-read+helper',
  },
  {
    path: 'apps/mobile/src/diet/__tests__/mealMenuRecognitionBoundaries.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/generatedReports/__tests__/recentMaterialContinuation.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/healthEvidence/healthContext/__tests__/calendarBoundary.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/externalWorkoutImport.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/healthRecordsChartGeometry.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/HealthRecordsObservedCategoryCommit.sqlite.test.tsx',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/localAutoSyncOwnerReplacement.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/healthkit/__tests__/settingsHealthAuthorizationOwner.sqlite.test.ts',
    kind: 'helper',
  },
  { path: 'apps/mobile/src/i18n/__tests__/appointmentCopy.test.js', kind: 'fs-read' },
  { path: 'apps/mobile/src/i18n/__tests__/modelSettings.test.js', kind: 'fs-read' },
  { path: 'apps/mobile/src/layout/__tests__/TitleBlurSurfaceNoTint.test.tsx', kind: 'fs-read' },
  { path: 'apps/mobile/src/layout/__tests__/topActionNativeGeometry.test.ts', kind: 'fs-read' },
  { path: 'apps/mobile/src/layout/__tests__/topActionOwnership.test.ts', kind: 'fs-read' },
  {
    path: 'apps/mobile/src/localDataClear/__tests__/localDataFolders.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/memory/__tests__/HistoryMemoryCorrection.sqlite.test.tsx',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/memory/__tests__/savedMemoryPrivacyText.sqlite.test.ts',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/memory/__tests__/savedMemoryReadDiagnostics.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/memory/__tests__/savedMemoryReuseMarks.sqlite.test.tsx',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/providers/__tests__/featureVendorBoundary.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/providers/__tests__/optionProcessingLocation.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/providers/apiKey/__tests__/apiKeyFeatureSupport.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/providers/selection/__tests__/NoProviderLogoFiles.test.js',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/providers/selection/__tests__/selectableModelToolCalling.test.ts',
    kind: 'fs-read+helper',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/carriedSummaryErasure.sqlite.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/conversationSessionListMaintenance.sqlite.test.tsx',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/markWriters.test.ts',
    kind: 'fs-read+helper',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/overviewReadTrace.sqlite.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/periodRemovalNativeManifest.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/recentOrdinaryIndexMaintenance.sqlite.test.tsx',
    kind: 'helper',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/savedMemoryShareRevision.sqlite.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/startupSchemaCoverage.sqlite.test.ts',
    kind: 'fs-read',
  },
  {
    path: 'apps/mobile/src/storage/__tests__/storedRecordsSeenDate.test.ts',
    kind: 'fs-read+helper',
  },
];
