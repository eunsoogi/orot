/** Maps Swift test files that extend an XCTest suite declared in another source file. */
export const swiftSuiteExtensions = new Map([
  [
    'OrotIntegrationTests/NavigationShortRailFrameIntegrationTests.swift',
    'NavigationRailFrameIntegrationTests',
  ],
  ['OrotUITests/DailyReminderHistoryRetryObservation.swift', 'DailyReminderDeliveryUITests'],
  ['OrotUITests/ClassificationReaderGeometryUITests.swift', 'AppointmentConsentUITests'],
  ['OrotUITests/ClassificationStagesUITests.swift', 'AppointmentConsentUITests'],
  ['OrotIntegrationTests/RealtimeVoiceToolLifecycleTests.swift', 'RealtimeVoiceLifecycleTests'],
  ['OrotIntegrationTests/LiveCallCaptionTests.swift', 'RealtimeVoiceLifecycleTests'],
  ['OrotIntegrationTests/RealtimeVoiceResultDispatchTests.swift', 'RealtimeVoiceLifecycleTests'],
  [
    'OrotIntegrationTests/RealtimeVoiceBatchProofAdmissionTests.swift',
    'RealtimeVoiceLifecycleTests',
  ],
  ['OrotIntegrationTests/RealtimeVoiceManagedResponsesTests.swift', 'RealtimeVoiceLifecycleTests'],
  [
    'OrotIntegrationTests/RealtimeVoiceCanonicalHealthAdmissionAssertions.swift',
    'RealtimeVoiceLifecycleTests',
  ],
  [
    'OrotIntegrationTests/RealtimeVoiceV3BatchContinuationTests.swift',
    'RealtimeVoiceLifecycleTests',
  ],
  [
    'OrotIntegrationTests/RealtimeVoiceManagedTerminalResponseTests.swift',
    'RealtimeVoiceLifecycleTests',
  ],
  ['OrotIntegrationTests/RealtimeVoiceSystemLifecycleTests.swift', 'RealtimeVoiceLifecycleTests'],
  ['OrotIntegrationTests/RealtimeVoiceCommonV3RepeatingTests.swift', 'RealtimeVoiceLifecycleTests'],
  [
    'OrotIntegrationTests/RealtimeVoiceNativeRegistryAssertions.swift',
    'RealtimeVoiceLifecycleTests',
  ],
  [
    'OrotIntegrationTests/RealtimeVoiceForegroundAdmissionTests.swift',
    'RealtimeVoiceLifecycleTests',
  ],
  [
    'OrotIntegrationTests/WindowPresentationAnchorIntegrationTestSupport.swift',
    'WindowPresentationAnchorIntegrationTests',
  ],
  ['OrotUITests/OverviewComposerHistoryUITests.swift', 'ConversationHistoryDuoUITests'],
  ['OrotUITests/ConversationPendingPhotoUITests.swift', 'ConversationSentPhotoRestoreUITests'],
  ['OrotUITests/SavedDocumentCatalogReadingUITests.swift', 'SavedDocumentNavigationUITests'],
  ['OrotUITests/ConversationSourceReturnUITests.swift', 'EvidenceSourceDuoUITests'],
  ['OrotUITests/HealthRecordsDetailDuoUITests.swift', 'HealthImportDuoUITests'],
  ['OrotUITests/HealthImportOrdinaryChartUITestSupport.swift', 'HealthImportUITests'],
  ['OrotUITests/SettingsBackupDuoUITests.swift', 'RootNavigationUITests'],
  ['OrotUITests/SettingsDisplayModeUITests.swift', 'RootNavigationUITests'],
  ['OrotUITests/RootSettingsNavigationUITests.swift', 'RootNavigationUITests'], // Multiple files may extend one suite.
  ['OrotUITests/SettingsPortraitNavigationUITests.swift', 'RootNavigationUITests'],
  ['OrotUITests/NavigationVoiceOverUITests.swift', 'RootNavigationUITests'],
  ['OrotUITests/ProviderSelectionDuoUITests.swift', 'RootNavigationUITests'],
  ['OrotUITests/AppointmentNextVisitUITests.swift', 'AppointmentsUITests'],
  ['OrotUITests/AppointmentIdentityDuoUITests.swift', 'AppointmentsUITests'],
  ['OrotUITests/AppointmentEdgeScrollUITests.swift', 'AppointmentsUITests'],
  ['OrotUITests/VisitQuestionReturnUITests.swift', 'VisitQuestionConsentUITests'],
  ['OrotUITests/SavedDocumentGalleryRotationUITests.swift', 'SavedDocumentNavigationUITests'],
]);
