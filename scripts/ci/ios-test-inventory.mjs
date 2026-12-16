import {
  iosTestConfig,
  iosTestSelectionProfile,
  representativeSpeechTests,
  speechJourneyTests,
} from './ios-test-config.mjs';
import { iosFixtureGroups, selectIosFixtureGroup } from './ios-test-fixture-groups.mjs';
import { duoTests } from './duo-test-inventory.mjs';
import { fixtureIsolationTests } from './fixture-isolation-test-phases.mjs';
import { recordingPersistenceTests } from './recording-persistence-test-phases.mjs';
import { statePersistenceTests } from './state-persistence-test-phases.mjs';
import { encounterReviewPersistenceTests } from './encounter-review-test-inventory.mjs';
import { coreTests } from './ios-core-test-inventory.mjs';

const providerTests = [
  'OrotIntegrationTests/RagWorkflowIntegrationTests/testPublicRetrievalReturnsAnAnswerWithGroundedCitations',
  'OrotIntegrationTests/AppleModelIntegrationTests/testStreamingFailurePreservesKnownNativeDecisions',
  'OrotIntegrationTests/AppleModelIntegrationTests/testPrivateCloudRouteAdmissionIsFailClosed',
  'OrotIntegrationTests/AppleModelIntegrationTests/testMockAvailabilityGenerationStreamingCancellationAndFailures',
  'OrotIntegrationTests/AppleWorkflowIntegrationTests/testMockCalendarClassificationCitedQuestionsAndWorkflowCancellation',
  'OrotIntegrationTests/AppleWorkflowIntegrationTests/testThreeMockCalendarClassificationsAndTwoImportsKeepOneMedicalOccurrence',
  'OrotIntegrationTests/ProviderIntegrationTests/testSyntheticCatalogStreamLimitAndCancellationUseProviderBridge',
  'OrotIntegrationTests/ProviderIntegrationTests/testSyntheticToolDefinitionAndLocalResultRoundTripUseProviderBridge',
  'OrotIntegrationTests/StandardAdapterIntegrationTests/testStandardAdaptersPreserveNativeDispatchSchemasToolsUsageAndCancellation',
  'OrotIntegrationTests/HealthIntegrationTests/testAuthorizationScopesAndSyntheticSamplesStayExplicit',
  'OrotIntegrationTests/HealthIntegrationTests/testBatchSampleSnapshotMatchesPerSampleSerialization',
  'OrotIntegrationTests/HealthIntegrationTests/testWorkoutReadScopeAndDurationStayExplicit',
  'OrotIntegrationTests/HealthIntegrationTests/testSyntheticSleepNormalizationAndAnchorResume',
];
// Both protected-item checks require Face ID enrollment; the positive case also opens a match prompt.
const interactiveAuthenticationTests = [
  'OrotIntegrationTests/KeychainAuthenticationIntegrationTests/testKeychainQueryUsesFreshContextAndBlocksProtectedLookupWithoutUi',
  'OrotIntegrationTests/KeychainAuthenticationIntegrationTests/testProtectedKeychainReadUsesPromptedContextAfterBiometricMatch',
];
export const backupTests = [
  'OrotUITests/BackupPersistenceUITests/testKeyAndMemoryTombstonesSurviveProcessRestart',
  'OrotUITests/BackupPersistenceUITests/testLegacyRecordingRetainsStrictSourceProtectionGate',
  'OrotUITests/BackupPersistenceUITests/testFailedKeyMigrationRollsBackAndRecoversAfterRestart',
  'OrotUITests/BackupPersistenceUITests/testSeedAppContainerSnapshot',
  'OrotUITests/BackupPersistenceUITests/testRecoverAppContainerSnapshot',
];
export const healthImportTests = [
  'OrotUITests/HealthImportUITests/testSyntheticBloodPressurePersistsAndReplaysAfterProcessRestart',
  'OrotUITests/HealthImportUITests/testCommonObservationsUseEncryptedStorageAndIdempotentReplay',
  'OrotUITests/HealthImportUITests/testWorkoutHeartRateChartReportsLinkedRangesSingletonsAndMissingDays',
  'OrotUITests/HealthImportUITests/testRecordsWorkoutNativeDeadlineRequiresExplicitRetry',
  'OrotUITests/UnifiedImportUITests/testSyntheticConsentMeasurementsAndExplicitCalendarConfirmation',
  'OrotUITests/UnifiedImportUITests/testCancellationPreventsQueriesAndPersistenceBeforeSameSelectionRetry',
  // Real document-picker journeys run in both the Debug import suite and Release fixture suite.
  'OrotUITests/MedicalDocumentImportJourneyUITests/testTextBasedPdfCanBeReviewedSavedAndOpenedWithProvenance',
  'OrotUITests/MedicalDocumentImportJourneyUITests/testDuplicateImportKeepsSavedOriginalAndProvenance',
  'OrotUITests/MedicalDocumentImportJourneyUITests/testScannedPdfIsRejectedWithoutSavingSource',
  'OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch',
  'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerCancelRestoresInteraction',
  'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerGestureDismissalRestoresInteraction',
  'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerRecoversAfterBackgroundAndForeground',
];
export const localModelTests = [
  'OrotIntegrationTests/LocalModelIntegrationTests/testFreshE5RetrievalMeasurementsAndInferenceCancellation',
  'OrotIntegrationTests/LocalModelIntegrationTests/testE5IndexAndKoreanRetrievalSurviveProcessRestart',
  'OrotIntegrationTests/LocalModelIntegrationTests/testFreshHybridSearchPreservesFiltersLocatorsAndTemporaryTableCleanup',
  'OrotIntegrationTests/LocalModelIntegrationTests/testHybridRetainedVectorSurvivesProcessRestartWithoutReindexing',
];
export const microphoneTests = [
  'OrotUITests/MicrophoneMeteringUITests/testMeteringEventsPauseResumeAndExplicitCleanup',
  'OrotUITests/MicrophoneMeteringUITests/testWallClockDeadlineEndsCaptureAndCleansItsArtifact',
];
export const providerSelectionTests = [
  'OrotUITests/ProviderSelectionUITests/testAuthSessionCancellationRouteExitRetryAndCallbackKeepSelectionExplicit',
  'OrotUITests/ProviderSelectionUITests/testExplicitSelectionAndKeychainRestoreNeverChooseAnAutomaticFallback',
  'OrotUITests/ProviderSelectionUITests/testSignOutCancelsTheOpenResponseAndSurvivesProcessRestartBeforeRelogin',
  'OrotUITests/ProviderCatalogAccountUITests/testAccountActionStaysAccessibleAndCenteredWithLargeText',
  'OrotUITests/ProviderCatalogAccountUITests/testLongKoreanPermissionGuidanceWrapsBeforeTheRefreshAction',
  'OrotUITests/SettingsConsentUITests/testExplicitThreeTabGrantsAndRevocationSurviveProcessRestart',
  'OrotUITests/SettingsVoiceCatalogUITests/testLegacyCachedVoiceModelsExposeOnlyPublicIdentifiersAndKeepRefresh',
  'OrotUITests/SettingsVoiceCatalogUITests/testFeatureVoiceCatalogKeepsCachedSpeechUnavailableAndRefreshesWithoutKeys',
  'OrotUITests/DailyReportLocalRecoveryUITests/testPublishedFinalOutputRestartsAndOnlyExplicitCurrentResumeSaves',
  'OrotUITests/DailyReportLocalRecoveryUITests/testActualRecoveryConsumerRestartsWithoutAutomaticSaveAndSavesOnceExplicitly',
];
export const fixtureTests = [
  'OrotUITests/SummaryAndLiteratureUITests/testSavedSummaryRestoresAfterRelaunchAndHistoryReadRecoversAcrossAppearances',
  'OrotUITests/SummaryAndLiteratureUITests/testLiteratureConsentSearchRecoveryAndCancelledReadAcrossAppearances',
  'OrotUITests/AiFeatureNavigationUITests/testRootFeatureRoutesKeepTheirClearanceAndRecoverWhenNoProviderIsSelected',
  'OrotUITests/AiFeatureNavigationUITests/testAiScreensAndSeparateHistoriesAcrossAppearanceChanges',
  'OrotUITests/AiFeatureNavigationUITests/testEvidenceKindsAndRecoveryAcrossAppearances',
  // Home reflow runs on the ordinary iPhone fixture and the opt-in Duo destination.
  'OrotUITests/OverviewDuoUITests/testOverviewSummariesReflowAndVisitPreparationRemainsReachable',
  'OrotUITests/OverviewDuoUITests/testLargeTextOverviewActionsStayWithinContentWidth',
  'OrotUITests/OverviewDuoUITests/testOverviewContentClearsBottomNavigation',
  'OrotUITests/WindowGeometryUITests/testIPhoneGeometryEventsMatchUIKitAndRetainQuestionDraftAcrossSourceNavigation',
  'OrotUITests/OrientationPresentationAnchorUITests/testLandscapeTransitionRetainsQuestionDraftAndSourceRoute',
  'OrotUITests/SafeAreaNavigationUITests/testSystemInsetsAcrossHomeHealthImportRecordingAndBloodPressureLibrary',
  'OrotUITests/RootNavigationUITests/testAiFeatureSafeAreaActionsAndCancelledThenCompletedEdgeBack',
  'OrotUITests/RecordingLibraryUITests/testSavedMetadataAndTranscriptReviewRemainReadableAcrossLiveAppearanceChanges',
  'OrotUITests/RecordingLibraryUITests/testRecordingConsentAndSeparateLibraryAcrossAppearanceChanges',
  'OrotUITests/RecordingLibraryUITests/testActiveAndPausedRecordingControlsAcrossAppearanceChanges',
  'OrotUITests/RecordingLibraryUITests/testLargeTextKeepsTranscriptSaveReachableWithKeyboardVisible',
  'OrotUITests/RecordingLibraryUITests/testLargeTextSavedRecordingCorrectionSurvivesReopening',
  'OrotUITests/RecordingLibraryUITests/testSavedRecordingRowsRemainReadableInA320PointViewport',
  // This disposable fixture records the production confirmation-to-refresh timing distribution.
  'OrotUITests/RecordingDeletionLatencyUITests/testSyntheticRecordingDeletionTimingDistribution',
  'OrotUITests/RecordingDeletionRecoveryUITests/testFailedDeletionRestoresAudioAndKeepsSourceDuringSlowListRead',
  'OrotUITests/RecordingDeletionRecoveryUITests/testDelayedAudioCleanupKeepsProgressUntilCleanupCompletes',
  'OrotUITests/RecordingDeletionRecoveryUITests/testFreshRecordingCanBeDeletedImmediatelyAfterStopAndSave',
  'OrotUITests/RecordingPlaybackUITests/testSavedAudioPlaybackStopsCompletesAndReopensBeforeMissingFileRecovery',
  'OrotUITests/RecordingPlaybackUITests/testPlaybackRecoversAfterTheSimulatedOutputRouteLoss',
  'OrotUITests/UnifiedImportUITests/testProviderSelectionUsesTheRealRecordsRouteAcrossAppearanceChangesBeforeImport',
  'OrotUITests/NextVisitReviewUITests/testSaveRemainsAboveTheActualKeyboardWhileEditingTheThirdQuestion',
  'OrotUITests/RootNavigationUITests/testLargeTextKeepsRootTabsAndRecordingActionsReachable',
  'OrotUITests/NextVisitReviewUITests/testCitedReviewSaveCancelAndReloadRetainTheSavedQuestionsAcrossAppearanceChanges',
  'OrotUITests/KeyboardSafeAreaUITests/testKoreanPrimaryActionRemainsReachableWithLargeTextAndKeyboardOpen',
  'OrotUITests/KeyboardSafeAreaUITests/testConversationOutputComposerAndSwipeUndoAcrossAppearances',
  'OrotUITests/ConversationComposerDockUITests/testDockRemainsReachableAcrossConversationStates',
  'OrotUITests/ConversationRetentionUITests/testStreamSurvivesNavigationBackgroundAndRestoresAfterRestart',
  'OrotUITests/ConversationContinuousEntryUITests/testContinuousEntryRestoresChoiceBoundaryAfterRestart',
  'OrotUITests/AssistantAppearanceUITests/testRequiredAppearanceNameKeyboardAndRelaunch',
  'OrotUITests/AssistantReplyEntryUITests/testSavedReplyWaitsForAppearanceAndOpensAfterSave',
  'OrotUITests/ReplyFocusGeometryUITests/testSavedReplyAndNewerGenerationRevealWithinRealViewport',
  'OrotUITests/ConversationRetentionUITests/testCompletionCommitsOnceWhileAnotherConversationIsVisible',
  'OrotUITests/ConversationRetentionUITests/testCompletionCommitsWhileBackgroundLeaseIsActive',
  'OrotUITests/ConversationRetentionUITests/testNativeLeaseEndsAfterCommittedCompletion',
  'OrotUITests/ConversationRetentionUITests/testNativeLeaseEndsAfterProviderFailure',
  'OrotUITests/ConversationRetentionUITests/testNativeLeaseEndsAfterExplicitStop',
  'OrotUITests/ConversationToolEventsUITests/testSyntheticToolCallsExpandIndependentlyWithNativeTargets',
  'OrotUITests/ConversationA2UIAccessibilityUITests/testCompletedReplyAccessibilityLayoutScalesWithDynamicType',
  'OrotUITests/ConversationA2UIAccessibilityUITests/testVoiceOverReadsCompletedReplyInOrder',
  'OrotUITests/ConversationComposerDockUITests/testFailureKeepsComposerReachable',
  'OrotUITests/ConversationComposerDockUITests/testCompactContinuousConversationRetainsEarlierTurns',
  'OrotUITests/ConversationHealthSummaryUITests/testSyntheticSummaryCardSourceRetryAndVoiceOver',
  'OrotUITests/RecordsReadingUITests/testCompactSavedMemoryAndSummaryRemainReadableAtLargeText',
  'OrotUITests/RecordsReadingUITests/testHistoricalMemoryReopensSameOriginalAfterForegroundReturn',
  // Keep the visit-entry review, long question, large text and native keyboard boundary in the fixture suite.
  'OrotUITests/ConversationVisitPreparationUITests/testLongPreparedQuestionKeepsAccessibleOrderWithLargeTextAndKeyboard',
  'OrotUITests/KeyboardSafeAreaUITests/testConversationLongTitlesAndFullSwipeAcrossTextSizes',
  'OrotUITests/PagedHealthRecordsUITests/testSecondPageValueAndShortThenCompleteBackSwipe',
  'OrotUITests/HealthImportUITests/testDisplayOnlyBloodPressureCompletionCounts',
  'OrotUITests/AppointmentConsentUITests/testDisclosureBlocksProviderUntilApprovalAndNeverSavesFailedClassification',
  'OrotUITests/AppointmentConsentUITests/testSettingsDisclosureAndDeclineAcrossAppearances',
  'OrotUITests/AppointmentConsentUITests/testClassificationReturnsThroughScheduleToHome',
  'OrotUITests/AppointmentConsentUITests/testApprovedBatchesExposeMeasuredProgressAndScrollableResults',
  'OrotUITests/AppointmentConsentUITests/testWideLargeTextReaderPreservesContentAndNativeDismissal',
  'OrotUITests/VisitQuestionConsentUITests/testDeclinedRemoteConsentStopsSendsAndCitedQuestionsRemainReviewable',
  'OrotUITests/VisitQuestionConsentUITests/testPublicSearchShowsConsentBeforeSyntheticSearch',
  'OrotUITests/VisitQuestionConsentUITests/testReviewedQuestionsPersistAcrossRestartAndStayScopedToTheirVisit',
  'OrotUITests/StorageMigrationUITests/testLegacyEncryptedSchemaReopensThroughAppointmentsAfterProcessRestart',
  'OrotUITests/AppointmentsUITests/testCreationEditingAndCancellationSurviveProcessRestarts',
  // Verify the appointment clinic can be cleared and replaced with ASCII and Unicode text.
  'OrotUITests/AppointmentTextSelectionUITests/testAppointmentClinicReplacementClearsASCIIAndUnicodeValues',
  // Large-text fallback is general UI coverage; Duo inventory owns live reflow coverage.
  'OrotUITests/AppointmentsUITests/testLargeTextKeepsAppointmentDetailsInOneReadableColumn',
  'OrotUITests/OverviewRetiredEntriesUITests/testRetiredEntriesStayAbsentFromOverviewRecordsAndSchedule',
  'OrotUITests/AppointmentReminderJourneyUITests/testDiagnosticConfirmedRejectionStopsBeforeOriginalSuccessAssertions',
  'OrotUITests/AppointmentReminderJourneyUITests/testActualRNFailureOriginSurvivesCleanupAndQueuedReconciliation',
  'OrotUITests/AppointmentReminderJourneyUITests/testLocalReplacementCancellationAndActualRunningAndColdNotificationTaps',
  'OrotUITests/AppointmentReminderJourneyUITests/testReminderControlsAndPreparationAcrossAppearancesAndLargeText',
  'OrotUITests/CalendarSelectionUITests/testOnlyTheSelectedSyntheticEventIsConfirmedFromTheScheduleTab',
  'OrotUITests/ScheduleCalendarUITests/testSelectedAppointmentSurvivesDarkLandscapeReflowAndConfirmation',
  'OrotUITests/ScheduleCalendarUITests/testLargeTextKeepsScheduleConfirmationReachable',
  'OrotUITests/ManualHistoryUITests/testKnownDateProvenanceAndCorrectionSurviveProcessRestart',
  'OrotUITests/ManualHistoryUITests/testUnknownDateAndConfirmedLineageDeletionSurviveProcessRestart',
  'OrotUITests/ManualHistoryUITests/testUnsavedDraftRequiresConfirmationBeforeLeavingManualHistory',
  'OrotUITests/ManualHistoryUITests/testHistoryAndMemorySlowSwipeReverseAndConfirmedDeletion',
  'OrotUITests/MedicalDocumentImportJourneyUITests/testTextBasedPdfCanBeReviewedSavedAndOpenedWithProvenance',
  'OrotUITests/MedicalDocumentImportJourneyUITests/testDuplicateImportKeepsSavedOriginalAndProvenance',
  'OrotUITests/MedicalDocumentImportJourneyUITests/testScannedPdfIsRejectedWithoutSavingSource',
  'OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch',
  'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerCancelRestoresInteraction',
  'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerGestureDismissalRestoresInteraction',
  'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerRecoversAfterBackgroundAndForeground',
];

/** Execution and result verification consume the same exact list, so unselected tests cannot silently disappear. */
export function iosTestInventory(profile, suite = 'all') {
  const spec = iosTestConfig(profile);
  // Compact and wide destinations run exactly the Core list, so they cannot drift from it.
  if (iosTestSelectionProfile(profile) !== profile)
    return iosTestInventory(iosTestSelectionProfile(profile), suite);
  if (suite === 'encounter-review-persistence' && profile === 'core')
    return encounterReviewPersistenceTests.slice();
  if (
    (![
      'all',
      'integration',
      'ui',
      'authentication',
      'preparation',
      'journey',
      'isolation',
      'recording-persistence',
      'state-persistence',
      'shared-persistence',
    ].includes(suite) &&
      !(profile === 'fixtures' && Object.hasOwn(iosFixtureGroups, suite))) ||
    (!['speech', 'core', 'fixtures'].includes(profile) && suite !== 'all') ||
    (suite === 'preparation' && profile !== 'speech') ||
    (suite === 'journey' && profile !== 'speech') ||
    (suite === 'authentication' && profile !== 'core') ||
    (suite === 'isolation' && profile !== 'core') ||
    (suite === 'recording-persistence' && profile !== 'core') ||
    (suite === 'state-persistence' && profile !== 'core') ||
    (suite === 'shared-persistence' && profile !== 'core') ||
    (profile === 'fixtures' && suite !== 'all' && !Object.hasOwn(iosFixtureGroups, suite))
  )
    throw new Error('Unsupported integration test suite selection');
  // Do not let an unknown Release profile fall through to the provider inventory.
  if (profile === 'duo') return duoTests.slice();
  if (suite === 'journey') return speechJourneyTests.slice();
  if (suite === 'authentication') return interactiveAuthenticationTests.slice();
  if (suite === 'isolation') return fixtureIsolationTests.slice();
  if (suite === 'recording-persistence') return recordingPersistenceTests.slice();
  if (suite === 'state-persistence') return statePersistenceTests.slice();
  if (suite === 'shared-persistence')
    return [...statePersistenceTests, ...recordingPersistenceTests];
  if (suite === 'preparation')
    return [
      'OrotIntegrationTests/SpeechAssetPreparationTests/testSelectedKoreanAssetsInstallWithoutRecognizingAnyFixture',
    ];
  const inventory = [
    ...(profile === 'speech'
      ? representativeSpeechTests
      : profile === 'core'
        ? coreTests
        : profile === 'backup'
          ? backupTests
          : profile === 'local-model'
            ? localModelTests
            : profile === 'fixtures'
              ? fixtureTests
              : profile === 'microphone'
                ? microphoneTests
                : profile === 'health-import'
                  ? healthImportTests
                  : profile === 'provider-selection'
                    ? providerSelectionTests
                    : providerTests),
  ];
  if (profile === 'fixtures') return selectIosFixtureGroup(inventory, suite);
  // Core and Speech integration and UI retain distinct result boundaries in their shared hosted cohort.
  // Both subsets remain mandatory and their union is the original complete inventory.
  if (suite === 'all') return inventory;
  const target = suite === 'integration' ? spec.integrationTarget : spec.uiTarget;
  return inventory.filter(
    (identifier) =>
      identifier.startsWith(target + '/') &&
      !fixtureIsolationTests.includes(identifier) &&
      !recordingPersistenceTests.includes(identifier) &&
      !statePersistenceTests.includes(identifier) &&
      !encounterReviewPersistenceTests.includes(identifier) &&
      !(profile === 'speech' && suite === 'integration' && speechJourneyTests.includes(identifier)),
  );
}
