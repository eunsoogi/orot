import { notificationTriggerClassDiagnosticTests } from './ios-test-trigger-class-diagnostic.mjs';

export const systemDisplayModeTest =
  'OrotUITests/RootNavigationUITests/testDisplayModeSystemFollowsDeviceAcrossColdRelaunch';

export const compactLiveVoiceSpeechDiagnostic =
  'OrotUITests/LiveVoiceStatusSpeechUITests/testVoiceOverReadsCompactLiveStatusAndControlsInOrder';

/** Joins the default lists after its first pass in a hosted job (issue #4948, criterion 31). */
export const overviewFirstDisplayTest =
  'OrotUITests/OverviewFirstDisplayUITests/testNothingChangesAfterTheFirstDisplayOfSavedWidgets';

/** These cases require a disposable install, explicit process boundaries, or a scheduled system event. */
export const iosAcceptanceDiagnosticTests = [
  overviewFirstDisplayTest,
  // Direct HealthKit selectors require an explicitly allocated empty medication catalog.
  'OrotIntegrationTests/NativeMedicationQueryTests/testEmptyNativeMedicationDoseChangesPreserveCursor',
  'OrotIntegrationTests/NativeMedicationQueryTests/testEmptyNativeMedicationSnapshotCompletes',
  'OrotIntegrationTests/NativeMedicationQueryTests/testEmptyNativeMedicationScopeStillRejectsInvalidInnerAnchor',
  // Select the Debug HealthKit fixture explicitly on a clean owned Simulator.
  'OrotUITests/HealthImportUITests/testOverviewWorkoutBusyFailureSurvivesForegroundUntilExplicitRetry',
  // This fresh-install probe reads protected Apple pages without configuring a model.
  'OrotUITests/AppleProtectedTranscriptUITests/testFreshInstallReadsRevisedTranscriptThroughProtectedOwner',
  // Use a fresh native Apple protected owner and a finite synthetic model script.
  'OrotUITests/AppleProtectedTranscriptUITests/testProtectedAppleReviewRequiresFreshApprovalAfterForegroundReturn',
  // Seed one generated photo on a fresh owned Simulator before selecting this case.
  'OrotUITests/ConversationSentPhotoRestoreUITests/testSentPhotoRestoresInItsConversationRowAfterRelaunch',
  // Explicit Core run. Seed the generated red and blue photos on an owned, disposable Simulator.
  'OrotUITests/ConversationSentPhotoRestoreUITests/testPendingPhotoStaysInHistoryAcrossTabsAndForeground',
  // An explicit Core run with four generated assets and local transport receipt verification.
  'OrotUITests/DietDayPhotoReviewUITests/testPartialReviewRetainsFoodAndReclassifiesOnlyUncheckedPhoto',
  // The held Visit request releases its actual short lease in background on an owned Core Simulator.
  'OrotUITests/ConversationVisitRetryUITests/testInterruptedVisitShortcutRetriesSameAppointmentAfterForegroundReturn',
  // The native saved-transcript bridge needs an empty owned Simulator and a synthetic account.
  'OrotUITests/SelectedEncounterNativeUITests/testStockPanelDispatchesOnceAndRejectsStoppedOrRevokedPages',
  'OrotUITests/SelectedEncounterNativeUITests/testSavedRecordingDetailReviewsTerminalRevisionAndSavesOnlyOnApproval',
  // Exercise Settings persistence across app relaunches on a fresh owned Simulator.
  'OrotUITests/RootNavigationUITests/testDisplayModeExplicitChoicesSurviveColdRelaunch',
  systemDisplayModeTest,
  // Starts a clean Simulator app with synthetic appearance and never submits the draft.
  'OrotUITests/ConversationHistoryDuoUITests/testOverviewComposerKeepsDraftAcrossTabsAndOpensDedicatedHistory',
  // Every retained History journey starts with its own empty protected store.
  'OrotUITests/ConversationHistoryDuoUITests/testOverviewReadOnlyHistoryKeepsAnEmptyViewportStable',
  'OrotUITests/ConversationHistoryDuoUITests/testOverviewReadOnlyHistoryKeepsAShortReplyVisible',
  'OrotUITests/ConversationHistoryDuoUITests/testOverviewHistoryCancelsPendingProtectedReportReadOnBack',
  'OrotUITests/ConversationHistoryDuoUITests/testOverviewHistoryKeepsUserScrollThroughHydrationAndReopen',
  // Reopen only disposable SQLite archive data in the actual History route.
  'OrotUITests/ConversationSavedA2UIUITests/testSavedPreviewIsReadOnlyAndLegacyActionFallsBackToFullText',
  // The saved-report sheet fixture holds protected evidence for an explicit dismissal check.
  'OrotUITests/ConversationSavedReportSourceUITests/testSavedReportSourceSheetPresentsBeforeReadingAndDismissesWhileLoading',
  // Direct synthetic saved sources isolate UIKit edge navigation from system-picker availability.
  'OrotUITests/SavedDocumentNavigationUITests/testSavedSourceSupportsEdgeSwipeAndSharedBackFromRecordsSummary',
  'OrotUITests/SavedDocumentNavigationUITests/testImportedCatalogKeepsItsScrollPositionAfterDetailBack',
  'OrotUITests/SavedDocumentNavigationUITests/testImportedCatalogOpensEachSelectedSourceAtLargestText',
  'OrotUITests/SavedDocumentNavigationUITests/testGalleryPhotoThumbnailRecoversAfterRotation',
  // Synthetic UI and pure queue policy: no microphone or provider calls.
  'OrotUITests/VoiceConversationCallUITests/testSyntheticFullScreenCallMuteResumeAndEndWithLargeText',
  // The status-bar gesture needs the compact phone's horizontal system bar.
  'OrotUITests/EvidenceSourceDuoUITests/testStatusBarScrollToTopKeepsTheOlderCitationAcrossSourceReturns',
  // Select a compact native viewport explicitly for the synthetic Live connection transition.
  'OrotUITests/VoiceConversationCallUITests/testLiveConnectingIndicatorInCompactWindow',
  // Temporarily enable VoiceOver on the explicitly selected Core simulator.
  compactLiveVoiceSpeechDiagnostic,
  'OrotIntegrationTests/VoiceConversationLifecycleTests/testDuplexOutputQueueHasFiniteBudget',
  'OrotIntegrationTests/VoiceConversationLifecycleTests/testDuplexCallbackBudgetSurvivesGenerationReset',
  // Existing-authorized on-device recognition with checked-in PCM; never opens input hardware.
  'OrotIntegrationTests/VoiceConversationLifecycleTests/testSyntheticPCMRecognitionContinuesAcrossTurns',
  // Real system synthesis is opt-in; the production adapter is silent and never opens the microphone.
  'OrotIntegrationTests/VoiceConversationLifecycleTests/testSystemSpeechCompletionAndStopReleasePlayback',
  'OrotIntegrationTests/AutomaticRecapPersistenceIntegrationTests/testSyntheticTranscriptionAutomaticallySavesOfficialRecap',
  'OrotIntegrationTests/AutomaticRecapPersistenceIntegrationTests/testOfficialRecapReadbackMatchesAfterNewProcess',
  'OrotIntegrationTests/DailyReminderSystemCenterTests/testDailyPreferenceRegistersPrivacySafeRequestWithSystemCenter',
  'OrotIntegrationTests/DailyReminderSystemCenterTests/testDailyCalendarTriggerRegistrationComparedWithOneShot',
  ...notificationTriggerClassDiagnosticTests,
  'OrotUITests/DailyReminderDeliveryUITests/testScheduledDailyReminderOpensPreparationFromSystemBanner',
  'OrotUITests/RecordingBackgroundRecoveryUITests/testSavedAudioReopensAfterBackgroundAndRelaunch',
  'OrotUITests/ChartFoundationUITests/testDenseChartPagesKeepOutlierReachable',
  // Read-only synthetic history exposes rendered timestamps and their iOS accessibility properties.
  'OrotUITests/ConversationHistoryTimestampUITests/testSavedHistoryShowsOnlyTimeOrDateWithMatchingAccessibilityText',
];

/** Explicit single-case Duo acceptance journeys stay selectable outside routine Duo runs. */
export const duoAcceptanceDiagnosticTests = [
  // Use an empty owned Duo to observe the keyboard and the read-only History citation together.
  'OrotUITests/EvidenceSourceDuoUITests/testCanonicalOverviewComposerReopensAfterHistoryDismissal',
  // Back and the next native drag must keep the same older Conversation citation anchored.
  'OrotUITests/EvidenceSourceDuoUITests/testOlderCitationFollowsTheReaderAcrossSourceReturns',
  // The expanded Live geometry diagnostic requires an unfolded Duo and an explicit test selection.
  'OrotUITests/VoiceConversationCallUITests/testLiveConnectingIndicatorInExpandedWindow',
  // Delete keeps its place on the inner display; the host opens and rotates the Duo.
  'OrotUITests/PageActionDeletePlaceUITests/testDeleteKeepsItsPlaceOnDuoAcrossRotation',
  // Widget drags follow two columns on the inner display; the host opens and turns the Duo.
  'OrotUITests/OverviewWidgetDragUITests/testWidgetDragsFollowColumnsOnOpenDuo',
  // The expanded Live transcript diagnostic uses large text and a synthetic call.
  'OrotUITests/LiveVoiceExpandedTranscriptUITests/testExpandedLiveStackWithLargeTextAndLongTranscript',
  'OrotUITests/ChartConsumerAcceptanceUITests/testOverviewNextVisitKeepsLongClinicAndScheduleReadable',
  'OrotUITests/ChartConsumerAcceptanceUITests/testOverviewNextVisitShowsEmptyAfterScheduleRetry',
  'OrotUITests/ConversationHistoryDuoUITests/testPreparedVisitKeepsRenderedOutgoingTextInsideItsBubble',
  // A held synthetic proposal observes one real continued grant and protected commit.
  'OrotUITests/ConversationBackgroundRoutingUITests/testOrdinaryProposalCommitsUnderContinuedBackgroundGrant',
  'OrotUITests/TestHostConnectionTests/testAppointmentRotationGeometryObservation',
  'OrotUITests/ChartConsumerAcceptanceUITests/testBloodPressureValuesAndDiastolicVoiceOver',
  // This speech test temporarily owns VoiceOver on the explicitly selected Duo simulator.
  'OrotUITests/LiveVoiceStatusSpeechUITests/testVoiceOverReadsExpandedLiveStatusAndControlsInOrder',
  'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerCancelRestoresInteraction',
  'OrotUITests/MedicalDocumentImportJourneyUITests/testTextBasedPdfCanBeReviewedSavedAndOpenedWithProvenance',
  // Opt-in synthetic Health Data capture saves native drag frames for visual inspection.
  'OrotUITests/HealthScrollIndicatorUITests/testExpandedDarkHealthDataMovingIndicator',
  // The stock Health Records viewport supplies its own drag PNGs and actual rail overlap tap.
  'OrotUITests/HealthScrollIndicatorUITests/testHealthLibraryMovingIndicatorAndOverlappingRailBack',
  // A populated stock Recent Records list exercises its outer drag strip and the shared Back target.
  'OrotUITests/SavedDocumentNavigationUITests/testDocumentCatalogOuterStripScrollsWithoutStealingBack',
  // Explicitly observe long-content bounds beside the native rail; keep default suites unchanged.
  'OrotUITests/RootNavigationUITests/testLargeTextKeepsRootTabsAndRecordingActionsReachable',
  'OrotUITests/RecordingBackgroundRecoveryUITests/testCancelAndSaveReopenExactRecordingAfterWindowReflow',
  // Compare scheduled registration on the Duo destination without running the banner journey.
  ...notificationTriggerClassDiagnosticTests,
  // The first display must also keep still beside the Duo rail.
  overviewFirstDisplayTest,
];
