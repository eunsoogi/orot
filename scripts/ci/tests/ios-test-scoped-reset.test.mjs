import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureTests } from '../ios-test-inventory.mjs';
import { iosFixtureResetMode, verifyIosFixtureReceipt } from '../ios-test-scoped-reset.mjs';

const token = '11111111-2222-4333-8444-555555555555';
const paths = ['database', 'wal', 'shm', 'recordings', 'deletions', 'exports'];
const keys = [
  'com.orot.mobile.database-encryption-key.v1',
  'com.orot.mobile.database-initialization.v1',
  'com.orot.mobile.provider-selection.v1',
  'com.orot.provider.openai.credentials',
  'com.orot.provider.openai.simulator-fixture',
  'com.orot.mobile.daily-reminder-intent.v1',
  'com.orot.mobile.daily-conversation-intent.v1',
];
const booleans = (names, value) => Object.fromEntries(names.map((name) => [name, value]));
const reset = {
  token,
  action: 'reset',
  ok: true,
  processIdentifier: 123,
  state: {
    paths: booleans(paths, false),
    keys: booleans(keys, false),
    keyFingerprint: null,
    preferencesEmpty: false,
    preferences: {
      OrotFixturePollution: false,
      'com.orot.provider.openai.ext-agent-host-id': false,
    },
    pollutedPreferencesAbsent: true,
    microphoneUndetermined: true,
    speechUndetermined: true,
  },
};

test('scoped reset requires complete observed absence and rejects each contaminated category', () => {
  assert.deepEqual(verifyIosFixtureReceipt(reset, 'reset', token), reset);
  const badStates = [
    ...paths.map((name) => ({ paths: { ...reset.state.paths, [name]: true } })),
    ...keys.map((name) => ({ keys: { ...reset.state.keys, [name]: true } })),
    { paths: {} },
    { keys: {} },
    { keyFingerprint: 'old' },
    { preferences: {} },
    { preferences: { ...reset.state.preferences, OrotFixturePollution: true } },
    {
      preferences: {
        ...reset.state.preferences,
        'com.orot.provider.openai.ext-agent-host-id': true,
      },
    },
    { pollutedPreferencesAbsent: false },
    { microphoneUndetermined: false },
    { speechUndetermined: false },
  ];
  for (const state of badStates)
    assert.throws(() =>
      verifyIosFixtureReceipt({ ...reset, state: { ...reset.state, ...state } }, 'reset', token),
    );
  for (const change of [
    { token: 'old' },
    { ok: false },
    { action: 'seed' },
    { processIdentifier: null },
  ])
    assert.throws(() => verifyIosFixtureReceipt({ ...reset, ...change }, 'reset', token));
});

test('cold pollution proof requires real database, files, keys, permission and foreign file/key sentinels', () => {
  const seeded = {
    ...reset,
    action: 'seed',
    state: {
      paths: booleans(paths, true),
      keys: booleans(keys, true),
      keyFingerprint: 'a'.repeat(64),
      microphoneGranted: true,
      foreignFile: true,
      foreignKey: true,
    },
  };
  assert.deepEqual(verifyIosFixtureReceipt(seeded, 'seed', token), seeded);
  for (const state of [
    { paths: { ...seeded.state.paths, database: false } },
    { keys: {} },
    { keyFingerprint: null },
    { microphoneGranted: false },
    { foreignFile: false },
    { foreignKey: false },
  ])
    assert.throws(() =>
      verifyIosFixtureReceipt({ ...seeded, state: { ...seeded.state, ...state } }, 'seed', token),
    );
});

test('fresh creation, visit preparation, migration, document import, backup and native permission cases retain full resets', () => {
  const full = fixtureTests.filter(
    (identifier) => iosFixtureResetMode('fixtures', identifier) === 'fresh-install',
  );
  // Stateful journeys, including symptom recovery and appointment input replacement, require a fresh local store.
  assert.deepEqual(full, [
    'OrotUITests/SummaryAndLiteratureUITests/testSavedSummaryRestoresAfterRelaunchAndHistoryReadRecoversAcrossAppearances',
    'OrotUITests/SummaryAndLiteratureUITests/testLiteratureConsentSearchRecoveryAndCancelledReadAcrossAppearances',
    'OrotUITests/OverviewDuoUITests/testOverviewSummariesReflowAndVisitPreparationRemainsReachable',
    'OrotUITests/OverviewDuoUITests/testLargeTextOverviewActionsStayWithinContentWidth',
    'OrotUITests/OverviewDuoUITests/testOverviewContentClearsBottomNavigation',
    'OrotUITests/OverviewWidgetDragUITests/testThreeWidgetDragsKeepMiddleSlotEdgeScrollAndCancellation',
    'OrotUITests/WindowGeometryUITests/testIPhoneGeometryEventsMatchUIKitAndRetainQuestionDraftAcrossSourceNavigation',
    'OrotUITests/OrientationPresentationAnchorUITests/testLandscapeTransitionRetainsQuestionDraftAndSourceRoute',
    // Compared launches share one seeded store that must start empty.
    'OrotUITests/ForegroundResponsivenessUITests/testRoutesReachSavedContentWithAndWithoutSyntheticWrites',
    'OrotUITests/RecordingDeletionLatencyUITests/testSyntheticRecordingDeletionTimingDistribution',
    'OrotUITests/RecordingDeletionRecoveryUITests/testFailedDeletionRestoresAudioAndKeepsSourceDuringSlowListRead',
    'OrotUITests/RecordingDeletionRecoveryUITests/testDelayedAudioCleanupKeepsProgressUntilCleanupCompletes',
    'OrotUITests/RecordingDeletionRecoveryUITests/testFreshRecordingCanBeDeletedImmediatelyAfterStopAndSave',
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
    // Tool-event disclosure uses the same fresh fixture store as the conversation journeys.
    'OrotUITests/ConversationToolEventsUITests/testSyntheticToolCallsExpandIndependentlyWithNativeTargets',
    'OrotUITests/ConversationA2UIAccessibilityUITests/testCompletedReplyAccessibilityLayoutScalesWithDynamicType',
    'OrotUITests/ConversationA2UIAccessibilityUITests/testVoiceOverReadsCompletedReplyInOrder',
    'OrotUITests/ConversationComposerDockUITests/testFailureKeepsComposerReachable',
    'OrotUITests/ConversationComposerDockUITests/testCompactContinuousConversationRetainsEarlierTurns',
    'OrotUITests/RecordsReadingUITests/testCompactSavedMemoryAndSummaryRemainReadableAtLargeText',
    'OrotUITests/RecordsReadingUITests/testHistoricalMemoryReopensSameOriginalAfterForegroundReturn',
    // The visit-preparation UI fixture keeps its synthetic conversation in a fresh app container.
    'OrotUITests/ConversationVisitPreparationUITests/testLongPreparedQuestionKeepsAccessibleOrderWithLargeTextAndKeyboard',
    'OrotUITests/StorageMigrationUITests/testLegacyEncryptedSchemaReopensThroughAppointmentsAfterProcessRestart',
    'OrotUITests/AppointmentTextSelectionUITests/testAppointmentClinicReplacementClearsASCIIAndUnicodeValues',
    'OrotUITests/OverviewRetiredEntriesUITests/testRetiredEntriesStayAbsentFromOverviewRecordsAndSchedule',
    'OrotUITests/AppointmentReminderJourneyUITests/testDiagnosticConfirmedRejectionStopsBeforeOriginalSuccessAssertions',
    'OrotUITests/AppointmentReminderJourneyUITests/testActualRNFailureOriginSurvivesCleanupAndQueuedReconciliation',
    'OrotUITests/AppointmentReminderJourneyUITests/testLocalReplacementCancellationAndActualRunningAndColdNotificationTaps',
    'OrotUITests/AppointmentReminderJourneyUITests/testReminderControlsAndPreparationAcrossAppearancesAndLargeText',
    'OrotUITests/ManualHistoryUITests/testKnownDateProvenanceAndCorrectionSurviveProcessRestart',
    'OrotUITests/ManualHistoryUITests/testUnknownDateAndConfirmedLineageDeletionSurviveProcessRestart',
    'OrotUITests/ManualHistoryUITests/testUnsavedDraftRequiresConfirmationBeforeLeavingManualHistory',
    'OrotUITests/ManualHistoryUITests/testHistoryAndMemorySlowSwipeReverseAndConfirmedDeletion',
    'OrotUITests/MedicalDocumentImportJourneyUITests/testTextBasedPdfCanBeReviewedSavedAndOpenedWithProvenance',
    'OrotUITests/MedicalDocumentImportJourneyUITests/testPlainTextOriginalCanPageAndCloseWithoutPdfCounter',
    'OrotUITests/MedicalDocumentImportJourneyUITests/testDuplicateImportKeepsSavedOriginalAndProvenance',
    'OrotUITests/MedicalDocumentImportJourneyUITests/testScannedPdfIsRejectedWithoutSavingSource',
    'OrotUITests/MedicalDocumentPhotoJourneyUITests/testSelectedPhotoSavesAndSurvivesRelaunch',
    'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerCancelRestoresInteraction',
    'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerGestureDismissalRestoresInteraction',
    'OrotUITests/MedicalDocumentPickerRecoveryUITests/testPhotoPickerRecoversAfterBackgroundAndForeground',
  ]);
  assert.equal(
    iosFixtureResetMode('fixtures', 'OrotUITests/NewTests/testUnknown'),
    'fresh-install',
  );
  for (const profile of [
    'microphone',
    'health-import',
    'provider-selection',
    'backup',
    'local-model',
  ])
    for (const identifier of fixtureTests)
      assert.equal(iosFixtureResetMode(profile, identifier), 'fresh-install');
});
