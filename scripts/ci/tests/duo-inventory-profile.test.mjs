import assert from 'node:assert/strict';
import test from 'node:test';
import { iosTestCohortTasks } from '../ios-test-cohorts.mjs';
import { iosTestExecutionPlan } from '../ios-test-execution-plan.mjs';
import { iosTestInventory } from '../ios-test-inventory.mjs';
test('Duo remains opt-in with its exact native test inventory', () => {
  const duoInventory = iosTestInventory('duo');
  const iPhoneFixtures = iosTestInventory('fixtures');
  const coreTests = iosTestInventory('core');
  const contextualDeparture =
    'OrotUITests/ManualHistoryUITests/testContextualBackAndHomeHonorDepartureConfirmationInRightRail';
  const manualHistoryRecovery =
    'OrotUITests/ManualHistoryUITests/testRouteOpenFailureRetryAndBackAfterDuoReflow';
  const manualHistoryReflow =
    'OrotUITests/ManualHistoryDuoUITests/testSelectedHistorySurvivesMeasuredDuoReflow';
  const manualHistoryOpenActions =
    'OrotUITests/ManualHistoryDuoUITests/testOpenDuoPageActionsPreserveDraftAndSave';
  const homeSummary =
    'OrotUITests/OverviewDuoUITests/testOverviewSummariesReflowAndVisitPreparationRemainsReachable';
  const homeLargeText =
    'OrotUITests/OverviewDuoUITests/testLargeTextOverviewActionsStayWithinContentWidth';
  const homeBottom = 'OrotUITests/OverviewDuoUITests/testOverviewContentClearsBottomNavigation';
  const homeArtifacts =
    'OrotUITests/OverviewArtifactDuoUITests/testOverviewArtifactActionsFollowNativeSections';
  const aiFeatureEntry =
    'OrotUITests/FeatureEntryDuoUITests/testFeatureEntryActionsStayWithinContentLaneAfterOrientationChange';
  const settingsHome =
    'OrotUITests/RootNavigationUITests/testSettingsLayoutTracksMeasuredDuoSpaceAndLargeText';
  const settingsAccounts =
    'OrotUITests/RootNavigationUITests/testSettingsAccountsLayoutTracksMeasuredPanels';
  const settingsProvider =
    'OrotUITests/RootNavigationUITests/testSettingsProviderLayoutTracksMeasuredPanels';
  const reactProviderRail =
    'OrotUITests/RootNavigationUITests/testExpandedReactProviderRailKeepsBackAboveSave';
  const providerAuthReflow =
    'OrotUITests/ProviderSelectionUITests/testAuthSessionCancellationRouteExitRetryAndCallbackKeepSelectionExplicit';
  const providerSelectionReflow =
    'OrotUITests/RootNavigationUITests/testProviderSelectionOverlayKeepsUnavailableProviderDisabledAcrossMeasuredDuoReflow';
  const settingsBackup =
    'OrotUITests/RootNavigationUITests/testBackupRecoveryReflowsWithinMeasuredDuoRegionsAndRemainsReachable';
  const privacySettingsReflow =
    'OrotUITests/SettingsPrivacyDuoUITests/testConsentConfirmationAndClearedStateSurviveDuoReflow';
  const recordsHub =
    'OrotUITests/RecordsHubUITests/testRecordsLaneSurvivesOrientationAndAppearanceChangesAtDefaultAndLargeText';
  const healthLibraryReflow =
    'OrotUITests/RecordsHubUITests/testHealthRecordTypeAndPeriodSurviveOrientationChanges';
  const healthImportLibrary =
    'OrotUITests/HealthImportDuoUITests/testHealthRecordsLibraryOpensHealthDataSettings';
  const healthDataSettingsReflow =
    'OrotUITests/HealthImportDuoUITests/testHealthDataSettingsReflowKeepsSelectionAndPermissionDisclosure';
  const diseaseHypothesesReflow =
    'OrotUITests/DiseaseHypothesesDuoUITests/testDuoReflowPreservesSelectedEvidenceAndSummaryActions';
  const evidenceSourceReflow =
    'OrotUITests/EvidenceSourceDuoUITests/testEvidenceSourceDetailsReflowWithoutLosingReturnState';
  const evidenceSourceBoundary =
    'OrotUITests/EvidenceSourceDuoUITests/testSyntheticSourceSelectionAndReturnKeepContentBoundaries';
  const healthImportReflow =
    'OrotUITests/HealthImportDuoUITests/testSelectedSourcesAndPendingImportSurviveDuoGeometryChanges';
  const healthImportLargeText =
    'OrotUITests/HealthImportDuoUITests/testLargeTextUsesOneReadableColumnForThePendingImport';
  const healthRecordDetailReflow =
    'OrotUITests/HealthImportDuoUITests/testHealthRecordPeriodAndRowsSurviveDuoGeometryChanges';
  const medicationHistoryReflow =
    'OrotUITests/HealthImportDuoUITests/testMedicationHistoryAndPeriodSurviveDuoReflow';
  const keyboardUndoReflow =
    'OrotUITests/KeyboardSafeAreaUITests/testConversationOutputComposerAndSwipeUndoAcrossAppearances';
  const conversationLongTitlesAndFullSwipe =
    'OrotUITests/KeyboardSafeAreaUITests/testConversationLongTitlesAndFullSwipeAcrossTextSizes';
  const savedOutputActions =
    'OrotUITests/ConversationHistoryDuoUITests/testSavedOutputActionsOpenAndReturnFromHistory';
  const historyRotationAccessibility =
    'OrotUITests/ConversationHistoryDuoUITests/testLandscapeHistoryKeepsLargeTextAndVoiceOverOrder';
  const conversationFailureRecovery =
    'OrotUITests/ConversationComposerDockUITests/testFailureKeepsComposerReachable';
  const syncStatusReflow =
    'OrotUITests/SettingsSyncStatusDuoUITests/testSyncStatusAndRecoveryStayInsideDuoRegionsAcrossReflow';
  const recordingLiveReflow =
    'OrotUITests/RecordingDuoUITests/testRecordingCaptureAndConsentSurviveLiveWindowReflow';
  const recordingReviewReflow =
    'OrotUITests/RecordingDuoUITests/testRecordingReviewRetainsTranscriptDraftAndSelectionAcrossWindowReflow';
  const activeTranscriptionReflow =
    'OrotUITests/AutomaticTranscriptionUITests/testActiveTranscriptionSurvivesDuoReflow';
  const savedDraftTranscription =
    'OrotUITests/AutomaticTranscriptionUITests/testScreenStopReachesSavedDraft';
  const savedRecordingsSelectionSummary =
    'OrotUITests/RecordingLibraryUITests/testSavedRecordingsSelectionSummaryReflowsAfterReturningFromReview';
  const duoKeyboardSave =
    'OrotUITests/NextVisitReviewUITests/testDuoRightRailKeepsKeyboardSaveInsideTheContentLane';
  const fourSidedOcclusion =
    'OrotUITests/SafeAreaNavigationUITests/testSystemInsetsAcrossHomeHealthImportRecordingAndBloodPressureLibrary';
  const scheduleReflow =
    'OrotUITests/ScheduleCalendarUITests/testSelectedAppointmentSurvivesDarkLandscapeReflowAndConfirmation';
  const scheduleLargeText =
    'OrotUITests/ScheduleCalendarUITests/testLargeTextKeepsScheduleConfirmationReachable';
  const appointmentsReflow =
    'OrotUITests/AppointmentsUITests/testAppointmentSelectionDetailsReflowAcrossDuoGeometry';
  const appointmentOuterEdge =
    'OrotUITests/AppointmentsUITests/testAppAppointmentOuterEdgeKeepsScrollAndRailBack';
  const classificationReflow =
    'OrotUITests/AppointmentConsentUITests/testDisclosureBlocksProviderUntilApprovalAndNeverSavesFailedClassification';
  const manualAppointmentReflow =
    'OrotUITests/AppointmentConsentUITests/testManualAppointmentRetainsDraftAcrossDuoReflow';
  const recordingShareDismissal =
    'OrotUITests/RecordingExportUITests/testActualAudioShareDismissalCleansTemporaryFilesAndPreservesSource';
  const standardKeyboardSave =
    'OrotUITests/NextVisitReviewUITests/testSaveRemainsAboveTheActualKeyboardWhileEditingTheThirdQuestion';
  const providerSelectionTests = iosTestInventory('provider-selection');
  const speechTests = iosTestInventory('speech');
  assert.deepEqual(duoInventory, [
    'OrotUITests/ChartConsumerAcceptanceUITests/testHomeLargeTextChartValuesRemainReachable',
    'OrotUITests/DailyReportEntryUITests/testSavedReportAndFollowUpFitPortraitDuoAtLargeTextInBothAppearances',
    'OrotUITests/DailyReportEntryUITests/testVoiceOverReadsSavedReportAndOpensFollowUp',
    'OrotUITests/DailyReportEntryUITests/testEncryptedSavedReportSurvivesRestartAcrossEntryPaths',
    'OrotUITests/DailyReportLoadingUITests/testSavedReportRemainsUsableWhilePreviewFailsAndRetries',
    'OrotUITests/TestHostConnectionTests/testHostLaunches',
    'OrotUITests/TestHostConnectionTests/testInitialNavigationObservationOnAIJourney',
    'OrotUITests/RootNavigationUITests/testRightRailKeepsAccessibleRootAndContextualNavigation',
    'OrotUITests/RootNavigationUITests/testRootTabRemainsAboveKeyboardAndDismissesIt',
    'OrotUITests/RootNavigationUITests/testVoiceOverReadsAndActivatesRightRailNavigation',
    'OrotUITests/RootNavigationUITests/testSettingsKeepsAccountsBackupAndPrivacyOnTheirOwnRoutes',
    homeSummary,
    homeLargeText,
    homeBottom,
    'OrotUITests/OverviewWidgetDragUITests/testThreeWidgetDragsKeepMiddleSlotEdgeScrollAndCancellation',
    'OrotUITests/OverviewWidgetDragUITests/testWidgetDragsFollowColumnsOnOpenDuo',
    homeArtifacts,
    settingsHome,
    'OrotUITests/RootNavigationUITests/testSettingsPortraitLayoutAndLargeText',
    'OrotUITests/RootNavigationUITests/testSettingsLargeTextTargetsRemainReachableBesideDuoRail',
    settingsAccounts,
    settingsProvider,
    reactProviderRail,
    providerAuthReflow,
    providerSelectionReflow,
    settingsBackup,
    privacySettingsReflow,
    aiFeatureEntry,
    'OrotUITests/FeatureEntryDuoUITests/testPortraitConversationActionsOpenHistoryAndStartNewSession',
    'OrotUITests/WindowGeometryUITests/testDuoGeometryEventsMatchUIKitAndRetainQuestionDraftAcrossSourceNavigation',
    'OrotUITests/WindowGeometryUITests/testDuoPortraitGeometryRetainsQuestionDraftAcrossSourceNavigation',
    'OrotUITests/OrientationPresentationAnchorUITests/testLandscapeTransitionRetainsQuestionDraftAndSourceRoute',
    scheduleReflow,
    scheduleLargeText,
    appointmentsReflow,
    appointmentOuterEdge,
    'OrotUITests/AppointmentsUITests/testSavedAppointmentIdentitySurvivesAppearanceEditAndRestart',
    classificationReflow,
    'OrotUITests/AppointmentConsentUITests/testClassificationReturnsThroughScheduleToHome',
    'OrotUITests/AppointmentConsentUITests/testApprovedBatchesExposeMeasuredProgressAndScrollableResults',
    'OrotUITests/AppointmentConsentUITests/testWideLargeTextReaderPreservesContentAndNativeDismissal',
    manualAppointmentReflow,
    contextualDeparture,
    manualHistoryRecovery,
    manualHistoryReflow,
    manualHistoryOpenActions,
    duoKeyboardSave,
    fourSidedOcclusion,
    recordingShareDismissal,
    recordsHub,
    healthLibraryReflow,
    healthImportLibrary,
    'OrotUITests/HealthImportDuoUITests/testSyntheticHealthLibraryAndDetailKeepContentBoundariesAtBothTextSizes',
    healthDataSettingsReflow,
    diseaseHypothesesReflow,
    evidenceSourceReflow,
    evidenceSourceBoundary,
    healthImportReflow,
    healthImportLargeText,
    healthRecordDetailReflow,
    medicationHistoryReflow,
    keyboardUndoReflow,
    conversationLongTitlesAndFullSwipe,
    savedOutputActions,
    historyRotationAccessibility,
    conversationFailureRecovery,
    'OrotUITests/ConversationComposerDockUITests/testDuoComposerAndActionsRemainReachable',
    syncStatusReflow,
    recordingLiveReflow,
    recordingReviewReflow,
    activeTranscriptionReflow,
    savedRecordingsSelectionSummary,
  ]);
  // Only cases with an iPhone counterpart also belong to Core or fixtures.
  assert.ok(iPhoneFixtures.includes(homeSummary));
  assert.ok(iPhoneFixtures.includes(homeLargeText));
  assert.ok(iPhoneFixtures.includes(homeBottom));
  assert.ok(!iPhoneFixtures.includes(homeArtifacts));
  assert.ok(!coreTests.includes(homeArtifacts));
  assert.ok(!iPhoneFixtures.includes(aiFeatureEntry));
  assert.ok(!iPhoneFixtures.includes(settingsHome));
  assert.ok(!iPhoneFixtures.includes(settingsBackup));
  assert.ok(!coreTests.includes(homeSummary));
  assert.ok(!coreTests.includes(homeLargeText));
  assert.ok(!coreTests.includes(homeBottom));
  assert.ok(!coreTests.includes(aiFeatureEntry));
  assert.ok(!coreTests.includes(settingsHome));
  assert.ok(!coreTests.includes(settingsBackup));
  assert.ok(!iPhoneFixtures.includes(recordsHub));
  assert.ok(!coreTests.includes(recordsHub));
  for (const duoOnlyCase of [
    'OrotUITests/RootNavigationUITests/testVoiceOverReadsAndActivatesRightRailNavigation',
    activeTranscriptionReflow,
    manualAppointmentReflow,
    manualHistoryRecovery,
    manualHistoryOpenActions,
    settingsAccounts,
    reactProviderRail,
    privacySettingsReflow,
    healthLibraryReflow,
    healthDataSettingsReflow,
    diseaseHypothesesReflow,
    evidenceSourceReflow,
    evidenceSourceBoundary,
    healthImportLibrary,
    healthImportReflow,
    healthImportLargeText,
    medicationHistoryReflow,
  ]) {
    assert.ok(!iPhoneFixtures.includes(duoOnlyCase));
    assert.ok(!coreTests.includes(duoOnlyCase));
  }
  assert.ok(iPhoneFixtures.includes(standardKeyboardSave));
  assert.ok(iPhoneFixtures.includes(keyboardUndoReflow));
  assert.ok(providerSelectionTests.includes(providerAuthReflow));
  assert.ok(speechTests.includes(savedDraftTranscription));
  assert.ok(!speechTests.includes(activeTranscriptionReflow));
  assert.ok(iPhoneFixtures.includes(scheduleReflow));
  assert.ok(iPhoneFixtures.includes(scheduleLargeText));
  assert.ok(iPhoneFixtures.includes(fourSidedOcclusion));
  assert.ok(coreTests.includes(recordingShareDismissal));
  const navigationImports = iosTestCohortTasks('navigation-imports').flatMap(
    (task) => task.identifiers,
  );
  const recordingEvidence = iosTestCohortTasks('recording-evidence').flatMap(
    (task) => task.identifiers,
  );
  assert.ok(navigationImports.includes(fourSidedOcclusion));
  assert.ok(recordingEvidence.includes(recordingShareDismissal));
  assert.ok(!duoInventory.includes(standardKeyboardSave));
  assert.ok(!iPhoneFixtures.includes(contextualDeparture));
  assert.ok(!iPhoneFixtures.includes(duoKeyboardSave));
  assert.ok(!coreTests.includes(contextualDeparture));
  assert.ok(!coreTests.includes(duoKeyboardSave));
  assert.ok(
    coreTests.includes(
      'OrotIntegrationTests/NavigationLayoutIntegrationTests/testContextualDisabledAccessibilityTracksUIKitStateWithoutTabSelection',
    ),
  );
  assert.throws(() => iosTestInventory('duo', 'integration'), /Unsupported/);
  assert.throws(() => iosTestInventory('duo', 'navigation'), /Unsupported/);
  assert.ok(iosTestExecutionPlan().every((job) => job.profile !== 'duo'));
});
