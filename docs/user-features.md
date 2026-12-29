# User-visible features

Every screen of the app, the actions a person can take on it, and every text key, each with one test that shows it (#4907, #4908). `none` means that no test shows the item today. A later deletion must leave every item in place.

- **Screens**: the routes of `appNavigationRoute.ts`, the root tabs of `rootTabs.ts` as `root <tab>`, and each component that opens a modal as `sheet <component>`.
- **Actions**: `<screen> › <kind> › <name>`. The name is the catalog text that a person reads or hears, or `#<testID>` when the label holds only personal data; `*` stands for a record key. `any screen` marks an action that tests show only as a separate part, without the route or sheet around it.
- **Texts**: the keys of `apps/mobile/src/i18n`. A text counts as shown when a test puts it on the screen or in an accessibility label. A part that the test keeps hidden from people (`accessibilityElementsHidden`) does not count. System alerts, notifications and text drawn by native code are not visible to these tests, so `none` does not mean that a text is unused. Two keys with the same words count together.

## How it is checked

- `CI, release, and quality gate tests` compares the screens and keys with the source and requires every named test to exist.
- `Unit and component tests` records what each mobile test shows and fails when the named test ran and no test of that run shows the item. A selected run skips unaffected tests, so items of skipped tests keep their last result.
- A pull request fails only for a mismatch that it creates. One that `main` already has is a warning that names the commit it came from. Runs on `main`, and pull requests of a #4907 stage, fail for every mismatch.
- What `main` lost comes from the newest finished `Unit Test` run on `main` that the pull request contains.
- The run prints actions that are not listed yet and texts that a test now shows. The artifact `ci-user-features-<run_id>-<run_attempt>` holds the list with these changes and the lost items.

## How to update it

Add a new screen or key by hand with its test, or replace this file with the one from the artifact. To update from a local run:

```sh
OROT_USER_FEATURE_DIR="$PWD/.cache/user-features" pnpm --filter @orot/mobile test:unit --runInBand <test files>
node scripts/ci/user-features.mjs update .cache/user-features
```

Remove an item, or change its test to `none`, only when an issue decided it. State the issue and the reason in the pull request's record; [code-size-budgets.md](code-size-budgets.md) shows how.

## Screens

| Screen | Shown by |
| --- | --- |
| `app-home` | `apps/mobile/src/externalMedicalEvidence/__tests__/LiteratureRouteLifecycle.test.tsx` |
| `appointments` | `apps/mobile/src/routes/__tests__/AppointmentManagementRepositoryReturn.test.tsx` |
| `conversation-follow-up` | `apps/mobile/src/aiFeatures/integration/__tests__/PersonalSourceSheet.test.tsx` |
| `conversation-history` | `apps/mobile/__tests__/ConversationSavedA2UIEntry.sqlite.test.tsx` |
| `daily-report` | none |
| `diet-meal` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisNavigationCompletion.sqlite.test.tsx` |
| `diet-menu-analysis` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisNavigationCompletion.sqlite.test.tsx` |
| `diet-review` | none |
| `disease-hypotheses` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `entry` | `apps/mobile/src/aiFeatures/integration/__tests__/PersonalToolSourceRoute.test.tsx` |
| `external-evidence` | `apps/mobile/src/externalMedicalEvidence/__tests__/LiteratureRouteLifecycle.test.tsx` |
| `generated-report-detail` | `apps/mobile/src/navigation/__tests__/RegisteredActionConsumerHeadings.sqlite.test.tsx` |
| `generated-report-source` | `apps/mobile/src/generatedReports/__tests__/StandaloneHealthSummarySource.sqlite.test.tsx` |
| `generated-reports` | `apps/mobile/src/navigation/__tests__/NavigationMaterialSwipeBack.test.tsx` |
| `health-records` | `apps/mobile/src/navigation/__tests__/NavigationCompactMaterialEdgeBack.test.tsx` |
| `health-records-detail` | `apps/mobile/src/routes/__tests__/HealthRecordsDetailRouteAdaptiveLayout.test.tsx` |
| `health-summary` | none |
| `manual-history` | `apps/mobile/src/navigation/__tests__/NavigationRouteRefreshHost.test.tsx` |
| `medical` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `medical-document-detail` | `apps/mobile/src/navigation/__tests__/NavigationRouteRefreshHost.test.tsx` |
| `medical-documents` | `apps/mobile/src/routes/__tests__/ImportedMedicalDocumentProtectedThumbnails.sqlite.test.tsx` |
| `medical-manual` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `overview-daily-summary` | `apps/mobile/src/routes/overview/OverviewDailyRegisteredTitle.sqlite.test.tsx` |
| `overview-disease-possibilities` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-health-summary` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-metric-selection` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-recent-changes` | `apps/mobile/src/routes/overview/OverviewRecentChangesNavigation.test.tsx` |
| `provider-selection` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `recording` | `apps/mobile/src/navigation/__tests__/NavigationCompactMaterialEdgeBack.test.tsx` |
| `recording-review` | `apps/mobile/src/routes/__tests__/SavedRecordingsRouteAdaptive.test.tsx` |
| `root diet` | `apps/mobile/src/navigation/__tests__/MeasuredFloatingSettingsTitle.test.tsx` |
| `root overview` | `apps/mobile/src/navigation/__tests__/NavigationNestedContentTransition.test.tsx` |
| `root records` | `apps/mobile/src/navigation/__tests__/NavigationNestedContentTransition.test.tsx` |
| `root settings` | `apps/mobile/src/navigation/__tests__/NavigationRouteAdapterSceneState.test.tsx` |
| `saved-memory-detail` | `apps/mobile/src/routes/__tests__/RecentManualMemoryTap.sqlite.test.tsx` |
| `saved-recordings` | `apps/mobile/src/navigation/__tests__/NavigationMaterialSwipeBack.test.tsx` |
| `saved-research` | none |
| `schedule` | `apps/mobile/src/routes/__tests__/ScheduleRouteRecoveryHeading.test.tsx` |
| `settings-account-anthropic-api` | none |
| `settings-account-chatgpt` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-account-gemini-api` | `apps/mobile/src/routes/__tests__/SettingsExternalProvidersRail.test.tsx` |
| `settings-account-openai-api` | none |
| `settings-accounts` | `apps/mobile/src/routes/__tests__/SettingsAccountsRouteLayoutOwner.test.tsx` |
| `settings-ai-tools` | `apps/mobile/src/routes/__tests__/SettingsRightRailLifecycle.test.tsx` |
| `settings-backup` | none |
| `settings-data-sources` | none |
| `settings-delete-data` | `apps/mobile/__tests__/AppDeleteAllData.sqlite.test.tsx` |
| `settings-diet` | `apps/mobile/src/routes/__tests__/SettingsDietRoute.sqlite.test.tsx` |
| `settings-display-mode` | `apps/mobile/__tests__/AppDisplayMode.test.tsx` |
| `settings-health-data` | `apps/mobile/src/routes/__tests__/SettingsAccountsRouteLayoutOwner.test.tsx` |
| `settings-memory` | `apps/mobile/src/routes/__tests__/SettingsPrivacyAutomaticMemory.test.tsx` |
| `settings-notifications` | `apps/mobile/src/routes/__tests__/SettingsRightRailLifecycle.test.tsx` |
| `settings-privacy` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `settings-privacy-policy` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings-provider` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceLayoutPolicy.test.tsx` |
| `settings-sync-status` | `apps/mobile/src/routes/__tests__/SettingsAccountsRouteLayoutOwner.test.tsx` |
| `sheet AppearanceEditor` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet ArchivedPairedDetailModal` | `apps/mobile/src/ragConversation/__tests__/ArchivedPairedDetails.sqlite.test.tsx` |
| `sheet ClassificationReaderFrame` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderFrame.test.tsx` |
| `sheet ConversationA2UIModalView` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIModal.test.tsx` |
| `sheet ConversationAttachmentChooserModal` | none |
| `sheet ConversationPhotoConsent` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `sheet ConversationReferencePickerSheet` | `apps/mobile/src/ragConversation/__tests__/ConversationReferencePickerSheet.test.tsx` |
| `sheet ConversationSessionDeletionPreviewModal` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionFocusAndGuards.sqlite.test.tsx` |
| `sheet DayClassificationSheet` | `apps/mobile/src/diet/__tests__/DayClassification.test.tsx` |
| `sheet FullScreenPhotoViewer` | `apps/mobile/src/layout/__tests__/PhotoViewerPassiveOwnership.test.tsx` |
| `sheet InferenceDisclosureSheet` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `sheet MealFoodEditor` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `sheet MealPartyPicker` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `sheet MealTimeSection` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `sheet NativeReviewProbe` | none |
| `sheet OverviewDailyReportDetail` | `apps/mobile/src/routes/overview/OverviewDailyRegenerationAction.test.tsx` |
| `sheet PersonalSourceSheet` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedFileSource.test.tsx` |
| `sheet PrivacyNoticeModal` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `sheet PublicToolSourceSheet` | `apps/mobile/src/layout/__tests__/ModalRailCapacity.test.tsx` |
| `sheet QuestionCopyPrompt` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `sheet ScheduleEventSheet` | `apps/mobile/src/calendar/__tests__/ScheduleEventMeasuredRail.test.tsx` |
| `sheet SettingsDailyReminderTimePicker` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderSection.test.tsx` |
| `sheet SourceEvidenceSheet` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCitationRender.sqlite.test.tsx` |
| `sheet VoiceConversationScreen` | `apps/mobile/__tests__/LiveVoiceStatusSpeechProbe.test.tsx` |
| `source-detail` | `apps/mobile/src/ragConversation/__tests__/ConversationSourceReturnScroll.test.tsx` |
| `summary-history` | `apps/mobile/src/aiFeatures/integration/__tests__/SummaryHistoryNavigation.test.tsx` |
| `visit-questions` | `apps/mobile/src/navigation/__tests__/NavigationRouteAdapterSceneState.test.tsx` |

## Actions

| Action | Shown by |
| --- | --- |
| `any screen › adjustable › {category} 기록` | `apps/mobile/src/ui/charts/__tests__/DailyHeartRateRanges.test.tsx` |
| `any screen › adjustable › {date} 기록 없음` | `apps/mobile/src/routes/overview/OverviewBloodPressureAxis.test.tsx` |
| `any screen › adjustable › {date}, 수축기 평균 {systolic} ({systolicMinimum}–{systolicMaximum}), 이완기 평균 {diastolic} ({diastolicMinimum}–{diastolicMaximum}) mmHg, 측정 {count}회` | `apps/mobile/src/routes/overview/OverviewWidgetChartHold.test.tsx` |
| `any screen › adjustable › {date}, 수축기 평균 {systolic}, 이완기 평균 {diastolic} mmHg, 측정 {count}회` | `apps/mobile/src/routes/overview/OverviewWidgetChartHold.test.tsx` |
| `any screen › adjustable › {hours}시간` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UILocalSlider.integration.test.tsx` |
| `any screen › adjustable › {hours}시간 {minutes}분` | `apps/mobile/src/ui/charts/__tests__/ChartBarTooltip.test.tsx` |
| `any screen › adjustable › {value} BPM` | `apps/mobile/src/ui/charts/__tests__/ChartTooltipViewport.test.tsx` |
| `any screen › adjustable › {value} kg` | `apps/mobile/src/ui/charts/__tests__/ChartBarTooltip.test.tsx` |
| `any screen › adjustable › {value}걸음` | `apps/mobile/src/ui/charts/__tests__/ChartPlotDailyTicks.test.tsx` |
| `any screen › adjustable › 재생 위치` | `apps/mobile/src/recording/__tests__/RecordingPlaybackSeek.test.tsx` |
| `any screen › adjustable › 혈압` | `apps/mobile/src/routes/overview/OverviewBloodPressureTile.test.tsx` |
| `any screen › button › #a` | `apps/mobile/src/navigation/__tests__/NavigationDeletePlace.test.tsx` |
| `any screen › button › #action-*` | `apps/mobile/src/layout/__tests__/AppButtonFilledShape.test.tsx` |
| `any screen › button › #ai-feature-*` | `apps/mobile/src/aiFeatures/__tests__/featureLocalizationRouting.test.tsx` |
| `any screen › button › #b` | `apps/mobile/src/navigation/__tests__/NavigationDeletePlace.test.tsx` |
| `any screen › button › #back` | `apps/mobile/src/navigation/__tests__/NavigationFallbackRailClear.test.tsx` |
| `any screen › button › #c` | `apps/mobile/src/navigation/__tests__/NavigationDeletePlace.test.tsx` |
| `any screen › button › #chatgpt-account-action` | `apps/mobile/src/providers/selection/__tests__/AccountPresentation.test.tsx` |
| `any screen › button › #confirm-*` | `apps/mobile/src/layout/__tests__/ConfirmActionSheetNeutralRail.test.tsx` |
| `any screen › button › #conversation` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIModal.test.tsx` |
| `any screen › button › #conversation-call-delete-*` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionControls.test.tsx` |
| `any screen › button › #conversation-call-session-delete-*` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionControls.test.tsx` |
| `any screen › button › #conversation-history` | `apps/mobile/src/navigation/__tests__/NavigationOpenRailOrdering.test.tsx` |
| `any screen › button › #conversation-local-file-source` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedFileSource.test.tsx` |
| `any screen › button › #conversation-session-start-delete-*` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionIntegration.sqlite.test.tsx` |
| `any screen › button › #conversation-voice-control` | `apps/mobile/src/ragConversation/__tests__/DisabledGlassActions.test.tsx` |
| `any screen › button › #diet-add` | `apps/mobile/src/navigation/__tests__/NavigationActionBarInsets.test.tsx` |
| `any screen › button › #diet-date-heading` | `apps/mobile/src/diet/__tests__/DietDateHeaderCentering.test.tsx` |
| `any screen › button › #diet-export` | `apps/mobile/src/navigation/__tests__/NavigationActionBarInsets.test.tsx` |
| `any screen › button › #diet-meal-card-*` | `apps/mobile/src/diet/__tests__/mealCardNutritionAccessibility.sqlite.test.tsx` |
| `any screen › button › #diet-meal-menu-serving-*` | `apps/mobile/src/diet/__tests__/MealMenuItemLayout.test.tsx` |
| `any screen › button › #diet-meal-party-custom` | `apps/mobile/src/diet/__tests__/MealDetailRoute.test.tsx` |
| `any screen › button › #disease-conversation-photo-open-*` | `apps/mobile/src/generatedReports/__tests__/ArchivedPossibilityPhotoSource.sqlite.test.tsx` |
| `any screen › button › #encounter-probe-cleanup` | `apps/mobile/__tests__/nativeReviewProbeLayout.test.tsx` |
| `any screen › button › #encounter-probe-close` | `apps/mobile/__tests__/nativeReviewProbeLayout.test.tsx` |
| `any screen › button › #encounter-probe-readback` | `apps/mobile/__tests__/nativeReviewProbeLayout.test.tsx` |
| `any screen › button › #encounter-probe-remove-source` | `apps/mobile/__tests__/nativeReviewProbeLayout.test.tsx` |
| `any screen › button › #encounter-probe-tools` | `apps/mobile/__tests__/nativeReviewProbeLayout.test.tsx` |
| `any screen › button › #external-evidence-search` | `apps/mobile/src/aiFeatures/__tests__/featureLocalizationRouting.test.tsx` |
| `any screen › button › #first` | `apps/mobile/src/navigation/__tests__/NavigationPageActionDock.test.tsx` |
| `any screen › button › #gemini-*` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeySelectionChoices.test.tsx` |
| `any screen › button › #generated-report-back` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportPagination.test.tsx` |
| `any screen › button › #generated-report-open` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportBrowser.test.tsx` |
| `any screen › button › #health-pattern-question-*` | `apps/mobile/src/routes/overview/OverviewHealthPatternContent.test.tsx` |
| `any screen › button › #manual-history-open-date-picker` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `any screen › button › #navigation-back` | `apps/mobile/src/navigation/__tests__/NavigationOverlayMeasurement.test.tsx` |
| `any screen › button › #navigation-page-action-overflow` | `apps/mobile/src/navigation/__tests__/NavigationMenuReflow.test.tsx` |
| `any screen › button › #navigation-recording` | `apps/mobile/src/navigation/__tests__/BottomNavigationMenuNative.test.tsx` |
| `any screen › button › #page-*` | `apps/mobile/src/navigation/__tests__/NavigationPageActionDock.test.tsx` |
| `any screen › button › #provider-selection-confirm` | `apps/mobile/src/navigation/__tests__/NavigationDirectCommitPlacement.test.tsx` |
| `any screen › button › #rag-conversation-cancel` | `apps/mobile/src/ragConversation/__tests__/ConversationGlassActionFallback.test.tsx` |
| `any screen › button › #rag-conversation-composer-details` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerWarningBudget.test.tsx` |
| `any screen › button › #rag-conversation-message-*` | `apps/mobile/src/ragConversation/__tests__/ConversationWithdrawnDailySources.test.tsx` |
| `any screen › button › #rag-conversation-send` | `apps/mobile/src/ragConversation/__tests__/ConversationGlassActionFallback.test.tsx` |
| `any screen › button › #rag-tool-event-*-toggle` | `apps/mobile/src/ragConversation/__tests__/ConversationExternalToolLabels.test.tsx` |
| `any screen › button › #rag-tool-group-toggle` | `apps/mobile/src/ragConversation/__tests__/ConversationWorkspaceProgress.test.tsx` |
| `any screen › button › #report` | `apps/mobile/src/layout/__tests__/ReportActionButton.test.tsx` |
| `any screen › button › #retry-*` | `apps/mobile/src/navigation/__tests__/NavigationOverflow.test.tsx` |
| `any screen › button › #save` | `apps/mobile/src/navigation/__tests__/NavigationOpenRail.test.tsx` |
| `any screen › button › #saved-research-delete-*` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionFocusAndGuards.sqlite.test.tsx` |
| `any screen › button › #saved-research-detail-delete-*` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionFocusAndGuards.sqlite.test.tsx` |
| `any screen › button › #saved-research-open-*` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionFocusAndGuards.sqlite.test.tsx` |
| `any screen › button › #schedule-date-event-overflow` | `apps/mobile/src/calendar/__tests__/ScheduleMonthGestures.test.tsx` |
| `any screen › button › #search-*` | `apps/mobile/src/aiFeatures/integration/__tests__/publicSearchConsentScreen.test.tsx` |
| `any screen › button › #settings-consent-*` | `apps/mobile/__tests__/settingsConsentUiServices.test.tsx` |
| `any screen › button › #start` | `apps/mobile/src/navigation/__tests__/NavigationDeletePlace.test.tsx` |
| `any screen › button › #tab-*` | `apps/mobile/src/navigation/__tests__/NavigationMenuReflow.test.tsx` |
| `any screen › button › #tab-settings` | `apps/mobile/src/navigation/__tests__/NavigationMenuReflow.test.tsx` |
| `any screen › button › #unified-import-start` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportScreenConcurrency.test.tsx` |
| `any screen › button › 1시간 전 알림` | `apps/mobile/src/appointmentReminders/__tests__/reminderControlsLayout.test.tsx` |
| `any screen › button › AI 분석` | `apps/mobile/src/recording/__tests__/RecordingTitleAction.test.tsx` |
| `any screen › button › AI 상태 다시 확인` | `apps/mobile/src/aiFeatures/integration/__tests__/visitMealCitationEdits.sqlite.test.tsx` |
| `any screen › button › Apple 복원 안내 열기` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `any screen › button › ChatGPT 계정 {accountNumber} 로그아웃 중…` | `apps/mobile/src/providers/selection/__tests__/SettingsAccountsPanels.test.tsx` |
| `any screen › button › ChatGPT 다시 로그인` | `apps/mobile/src/providers/selection/__tests__/ProviderCatalogAccount.test.tsx` |
| `any screen › button › OpenAI API 연결 해제` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `any screen › button › PDF 파일` | `apps/mobile/src/ragConversation/__tests__/ConversationLocalFileSourceShortRail.test.tsx` |
| `any screen › button › TXT 파일` | `apps/mobile/src/routes/overview/OverviewConversationPlainReply.test.tsx` |
| `any screen › button › iOS 설정 열기` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `any screen › button › iOS 설정에서 알림 권한 확인` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `any screen › button › {comparison} {outcome}에 차이가 있었나요?` | `apps/mobile/src/routes/overview/OverviewPatternProposals.sqlite.test.tsx` |
| `any screen › button › {count}장 중 {index}번째 {label}` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoPositionAccessibility.test.tsx` |
| `any screen › button › {date} 보고서 저장 재개` | `apps/mobile/__tests__/dailyRecoveryConsumerAcceptance.test.tsx` |
| `any screen › button › {exposure}에 따라 다음 날 {outcome}에는 어떤 차이가 있었나요?` | `apps/mobile/src/routes/overview/OverviewUnifiedPatternQuestions.test.tsx` |
| `any screen › button › {name} 빼기` | `apps/mobile/src/diet/__tests__/MealMenuListRow.test.tsx` |
| `any screen › button › {name} 영양 정보 연결` | `apps/mobile/src/diet/__tests__/MealNutritionLinkModalOwnership.sqlite.test.tsx` |
| `any screen › button › {outcome}의 기록은 {comparison} 비슷했나요?` | `apps/mobile/src/routes/overview/OverviewPatternProposals.sqlite.test.tsx` |
| `any screen › button › {provider} 연결 해제` | `apps/mobile/src/providers/apiKey/__tests__/RegistryApiKeyAccountRouteOwnership.test.tsx` |
| `any screen › button › {provider} 키 수정` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `any screen › button › {title} 원문 열기` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentAction.sqlite.test.tsx` |
| `any screen › button › 가슴 통증` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 가장 최근 백업으로 복원` | `apps/mobile/src/assistantAppearance/__tests__/StartupDefaultStoredDataRestore.test.tsx` |
| `any screen › button › 가져오기 취소` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportScreen.test.tsx` |
| `any screen › button › 가져오지 않기` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentReviewHeading.test.tsx` |
| `any screen › button › 감각이 둔해짐` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 건강 기록 수정` | `apps/mobile/src/memory/__tests__/HistoryMemoryCorrectionForm.test.tsx` |
| `any screen › button › 건강 앱 지금 다시 동기화` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `any screen › button › 검사일 지우기` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentExamDateControl.sqlite.test.tsx` |
| `any screen › button › 검토 완료하고 저장` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `any screen › button › 검토한 메모` | `apps/mobile/src/aiFeatures/integration/__tests__/OverviewPossibilityClosedAncestor.sqlite.test.tsx` |
| `any screen › button › 고혈압 일반 치료 정보 선택` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `any screen › button › 근거 {number}` | `apps/mobile/src/ragConversation/__tests__/ArchivedPairedDetails.sqlite.test.tsx` |
| `any screen › button › 근거 기록 보기` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationReminderReportTask.test.tsx` |
| `any screen › button › 근거 기록 접기` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSavedSection.test.tsx` |
| `any screen › button › 근거 보기` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIModalPair.test.tsx` |
| `any screen › button › 기다리지 않고 시작하기` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `any screen › button › 기록 또는 가능성 선택` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `any screen › button › 기록 없이 새로 시작` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `any screen › button › 기록 탭` | `apps/mobile/src/navigation/__tests__/NavigationMeasuredShortRail.test.tsx` |
| `any screen › button › 기록과 수정 이력 삭제` | `apps/mobile/src/memory/__tests__/HistoryMemoryDeletionAuthority.sqlite.test.tsx` |
| `any screen › button › 기록으로 저장` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentReviewHeading.test.tsx` |
| `any screen › button › 기억 공유` | `apps/mobile/src/memory/__tests__/SavedMemoryShareGesture.test.tsx` |
| `any screen › button › 기억 삭제` | `apps/mobile/src/memory/__tests__/SavedBookmarkSwipe.sqlite.test.tsx` |
| `any screen › button › 기준일 모름` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `any screen › button › 나중에 하기` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `any screen › button › 네이티브 인증 창 취소 검사` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `any screen › button › 녹음` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `any screen › button › 녹음 삭제` | `apps/mobile/src/recording/__tests__/SavedRecordingDeleteAction.test.tsx` |
| `any screen › button › 녹음 재개` | `apps/mobile/src/recording/__tests__/RecordingScreenProbe.test.tsx` |
| `any screen › button › 다시 요약하기` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTaskResult.test.tsx` |
| `any screen › button › 다시 요청` | `apps/mobile/src/ragConversation/__tests__/ConversationRestartLifetime.test.tsx` |
| `any screen › button › 다시 저장` | `apps/mobile/src/ragConversation/__tests__/ManualVisitRecords.test.tsx` |
| `any screen › button › 다시 찾기` | `apps/mobile/src/diet/__tests__/DietMenuPhotoProgress.test.tsx` |
| `any screen › button › 다음 기록` | `apps/mobile/src/ui/charts/__tests__/ChartPlot.test.tsx` |
| `any screen › button › 다음 달, {month}` | `apps/mobile/src/calendar/__tests__/CalendarMonthBoundaryNavigation.test.tsx` |
| `any screen › button › 다음 측정값` | `apps/mobile/src/ui/charts/__tests__/ChartPlotSelection.test.tsx` |
| `any screen › button › 다음 후보` | `apps/mobile/src/encounterReview/__tests__/EncounterCandidatePages.test.tsx` |
| `any screen › button › 달력에서 날짜 선택` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `any screen › button › 답변 수정` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `any screen › button › 답변 저장 다시 시도` | `apps/mobile/src/ragConversation/__tests__/ConversationSaveRecovery.test.tsx` |
| `any screen › button › 데이터 보기` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `any screen › button › 돌아가서 새 조사 요청` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceQuarantine.test.tsx` |
| `any screen › button › 동기화 켜기` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `any screen › button › 두 식사 합치기` | `apps/mobile/src/diet/__tests__/MealReviewResponsiveGrid.test.tsx` |
| `any screen › button › 등 통증` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 말하기 어려움` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 모델 바꾸기` | `apps/mobile/src/diet/__tests__/MealDetailPhotoModelSwitch.test.tsx` |
| `any screen › button › 모델 새로고침` | `apps/mobile/src/providers/selection/__tests__/CatalogAccountAlignment.test.tsx` |
| `any screen › button › 모델이 사진 분류에 응답하지 않았어요.` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `any screen › button › 모두 거절` | `apps/mobile/src/encounterReview/__tests__/EncounterReviewRouteActions.test.tsx` |
| `any screen › button › 모르겠어요` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 백업 중…` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `any screen › button › 변경된 일정으로 다시 확인` | `apps/mobile/src/calendar/__tests__/CalendarLinkingScreen.test.tsx` |
| `any screen › button › 보내는 정보 확인` | `apps/mobile/src/voiceSettings/__tests__/LiveToolsConsentOwnerRetirement.test.tsx` |
| `any screen › button › 복원하지 않고 새로 시작` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `any screen › button › 분류 모델과 전송 동의를 다시 확인해 주세요.` | `apps/mobile/src/diet/__tests__/dayClassificationInterruption.test.tsx` |
| `any screen › button › 분류를 취소했어요.` | `apps/mobile/src/diet/__tests__/dayClassificationInterruption.test.tsx` |
| `any screen › button › 사용할 ChatGPT 계정을 먼저 골라 주세요.` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionFlow.signOut.test.tsx` |
| `any screen › button › 사진` | `apps/mobile/src/ragConversation/__tests__/ConversationAttachmentPopover.test.tsx` |
| `any screen › button › 사진 보관함 접근이 허용되지 않았어요.` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `any screen › button › 사진 분류 취소` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `any screen › button › 사진 분류에 실패했어요. 다시 시도` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `any screen › button › 사진 접근 범위가 달라졌어요. 다시 눌러 확인해 주세요.` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `any screen › button › 삭제 중…` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentDeleteAction.test.tsx` |
| `any screen › button › 상세 닫기` | `apps/mobile/src/recording/__tests__/RecordingControlsExportSelection.test.tsx` |
| `any screen › button › 상세 정보 접기` | `apps/mobile/src/healthkit/__tests__/HealthRecordsHeartRateRange.test.tsx` |
| `any screen › button › 새 검토 시작` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `any screen › button › 새 식단 사진 추가` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `any screen › button › 새로 생기거나 우려되는 증상 없음` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 새로 시작` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `any screen › button › 생성된 자료` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `any screen › button › 생성에 사용한 이전 AI 결과 보기` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `any screen › button › 선택 지우기` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIChoice.integration.test.tsx` |
| `any screen › button › 선택 항목 가져오기` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportScreen.test.tsx` |
| `any screen › button › 선택한 계정의 모델 목록 불러오기` | `apps/mobile/src/providers/selection/__tests__/ProviderCatalogAccount.test.tsx` |
| `any screen › button › 선택한 녹음 제거` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerAttachmentOwnership.test.tsx` |
| `any screen › button › 선택한 분류 모델은 사진을 볼 수 없어요.` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `any screen › button › 선택한 사진을 준비하고 있어요.` | `apps/mobile/src/routes/__tests__/RetainedDietUnopenedReview.sqlite.test.tsx` |
| `any screen › button › 선택한 식사 삭제` | `apps/mobile/src/diet/__tests__/DietDeletePlace.test.tsx` |
| `any screen › button › 선택한 질문 저장 ({count})` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitAppointmentIcon.test.tsx` |
| `any screen › button › 선택한 후보 검토 후 저장` | `apps/mobile/src/encounterReview/__tests__/EncounterReviewRouteActions.test.tsx` |
| `any screen › button › 설정 저장 중…` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `any screen › button › 설정 탭` | `apps/mobile/src/navigation/__tests__/NavigationHostContinuity.test.tsx` |
| `any screen › button › 설정으로 이동` | `apps/mobile/src/diet/__tests__/DietMenuPhotoProgress.test.tsx` |
| `any screen › button › 설정하고 계속하기` | `apps/mobile/src/onboarding/__tests__/OnboardingHingePaneRender.test.tsx` |
| `any screen › button › 수정 내용 저장` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `any screen › button › 수정 저장` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `any screen › button › 숨이 참` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 시뮬레이터용 합성 녹음 준비` | `apps/mobile/src/recording/__tests__/RecordingProbeScreen.test.tsx` |
| `any screen › button › 시야 변화` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 시작하기` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingGeometry.test.tsx` |
| `any screen › button › 식단 기록 공유 끄기` | `apps/mobile/src/routes/__tests__/SettingsDietRecordSharingSection.test.tsx` |
| `any screen › button › 식단 내보내기` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `any screen › button › 식단 사진 전송 동의하기` | `apps/mobile/src/diet/__tests__/mealPhotoSavedConsent.sqlite.test.tsx` |
| `any screen › button › 식단 탭` | `apps/mobile/src/navigation/__tests__/NavigationMeasuredShortRail.test.tsx` |
| `any screen › button › 식사 {meals}개, 사진 {photos}장 내보내기` | `apps/mobile/src/diet/__tests__/DietDeletePlace.test.tsx` |
| `any screen › button › 식사 사진 {index}/{count}` | `apps/mobile/src/diet/__tests__/MealDetailPhotoPreviewAccessibility.test.tsx` |
| `any screen › button › 실제 비용 다시 확인` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `any screen › button › 실제 비용 확인` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `any screen › button › 실제로 물어봤어요` | `apps/mobile/src/ragConversation/__tests__/ManualVisitSpacing.test.tsx` |
| `any screen › button › 알림 끄기` | `apps/mobile/__tests__/reminderOriginControl.test.tsx` |
| `any screen › button › 알림 시간 {time}. 바꾸려면 탭하세요.` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `any screen › button › 앱으로 들어가기` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `any screen › button › 약 {count}개 모두 보기` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationCategoryCard.test.tsx` |
| `any screen › button › 어린이 또는 청소년` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 연결 관리` | `apps/mobile/src/providers/selection/__tests__/CatalogAccountAlignment.test.tsx` |
| `any screen › button › 오늘 선택하기` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportConversationFlowSelection.test.tsx` |
| `any screen › button › 오늘 요약하기` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportConversationFlowSelection.test.tsx` |
| `any screen › button › 오늘로` | `apps/mobile/src/diet/__tests__/DietDateHeaderCentering.test.tsx` |
| `any screen › button › 요청 취소` | `apps/mobile/src/ragConversation/__tests__/ConversationEarlierContinue.sqlite.test.tsx` |
| `any screen › button › 운동에 연결된 심박수 확인` | `apps/mobile/src/healthkit/__tests__/WorkoutHeartRateAction.test.tsx` |
| `any screen › button › 원본 녹음 듣기` | `apps/mobile/src/ragConversation/__tests__/retainedRecap.sqlite.test.tsx` |
| `any screen › button › 원본 출처 {index} 열기` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `any screen › button › 웹 출처 확인 불가` | `apps/mobile/src/externalMedicalEvidence/__tests__/PublicWebSourceLinks.test.tsx` |
| `any screen › button › 음성 대화 오류 확인` | `apps/mobile/src/voiceConversation/__tests__/boundLiveVoiceTransport.test.tsx` |
| `any screen › button › 음성 모델 새로고침` | `apps/mobile/src/providers/selection/__tests__/CatalogAccountAlignment.test.tsx` |
| `any screen › button › 음식 사진 {count}장 등록 검토` | `apps/mobile/src/routes/__tests__/RetainedDietUnopenedReview.sqlite.test.tsx` |
| `any screen › button › 음식 사진을 찾지 못했어요.` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `any screen › button › 의료진에게 물어볼 내용 확인` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentHistory.sqlite.test.tsx` |
| `any screen › button › 이 구간 듣기` | `apps/mobile/src/routes/__tests__/RecordingReviewSegmentPlayback.test.tsx` |
| `any screen › button › 이 날짜와 시간 선택` | `apps/mobile/src/dateSelection/__tests__/DateSelectionConversationCallers.test.tsx` |
| `any screen › button › 이 녹음에서 후보 찾기` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `any screen › button › 이 백업으로 복원` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `any screen › button › 이 보고서에 관해 대화하기` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusedSummary.test.tsx` |
| `any screen › button › 이 사진부터 나누기` | `apps/mobile/src/diet/__tests__/MealReviewResponsiveGrid.test.tsx` |
| `any screen › button › 이 시간 선택` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UILocalDate.integration.test.tsx` |
| `any screen › button › 이 식사 내보내기` | `apps/mobile/src/diet/__tests__/MealDetailTitleFocus.test.tsx` |
| `any screen › button › 이 식사 내보내기, 사진 {count}장` | `apps/mobile/src/navigation/__tests__/NavigationRegisteredHeaderLane.test.tsx` |
| `any screen › button › 이 식사 삭제` | `apps/mobile/src/navigation/__tests__/navigationRailAnchorLayout.test.tsx` |
| `any screen › button › 이 실행의 진단 상태 확인` | `apps/mobile/src/routes/__tests__/ProcessDiagnosticWitnessSettings.test.tsx` |
| `any screen › button › 이 일정 선택` | `apps/mobile/src/healthkit/unifiedImport/__tests__/EventKitImportSectionCurrentConfirmation.test.tsx` |
| `any screen › button › 이 제목 저장` | `apps/mobile/src/recording/__tests__/RecordingTitleAction.test.tsx` |
| `any screen › button › 이날 사진 분류` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `any screen › button › 이날 찍은 사진이 없어요.` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `any screen › button › 이어갈 수 있는지 확인` | `apps/mobile/src/ragConversation/__tests__/ConversationInterruptionRecovery.test.tsx` |
| `any screen › button › 이전 기록` | `apps/mobile/src/ui/charts/__tests__/ChartPlot.test.tsx` |
| `any screen › button › 이전 달, {month}` | `apps/mobile/src/calendar/__tests__/CalendarMonthBoundaryNavigation.test.tsx` |
| `any screen › button › 이전 대화 더 보기` | `apps/mobile/src/ragConversation/__tests__/ConversationReadingRestore.test.tsx` |
| `any screen › button › 이전 대화를 모두 표시했어요` | `apps/mobile/src/ragConversation/__tests__/ConversationPagedJumpToLatest.test.tsx` |
| `any screen › button › 이전 대화를 못 불러왔어요. 다시 시도` | `apps/mobile/src/ragConversation/__tests__/ConversationInfiniteHistory.test.tsx` |
| `any screen › button › 이전 대화를 불러오는 중이에요` | `apps/mobile/src/ragConversation/__tests__/ConversationRestoreIndicator.test.tsx` |
| `any screen › button › 이전 임시 사진을 정리하지 못했어요. 다시 시도해 주세요.` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerPhotoAccessoryBudget.test.tsx` |
| `any screen › button › 이전 증상 데이터 삭제: {description}` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `any screen › button › 이전 출처로 돌아가기` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `any screen › button › 이전 측정값` | `apps/mobile/src/ui/charts/__tests__/ChartPlotSelection.test.tsx` |
| `any screen › button › 이전 후보` | `apps/mobile/src/encounterReview/__tests__/EncounterCandidatePages.test.tsx` |
| `any screen › button › 인터넷 연결을 확인해 주세요.` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `any screen › button › 일반 질문으로 표시` | `apps/mobile/src/nextVisitQuestions/__tests__/InlineVisitQuestionCard.test.tsx` |
| `any screen › button › 임시 파일 생성 후 실패 시뮬레이션` | `apps/mobile/src/recording/__tests__/RecordingProbeScreen.test.tsx` |
| `any screen › button › 임신 중` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 임신 중이 아닌 성인` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 입력 확인` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 자동 백업 켜기` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `any screen › button › 자막 닫기` | `apps/mobile/src/ragConversation/__tests__/ConversationObservedVoiceQuote.test.tsx` |
| `any screen › button › 작업 이어하기` | `apps/mobile/src/ragConversation/__tests__/EmptyAssistantBubble.test.tsx` |
| `any screen › button › 작업 취소` | `apps/mobile/src/encounterReview/__tests__/EncounterReviewRouteActions.test.tsx` |
| `any screen › button › 저장 재개 취소` | `apps/mobile/__tests__/dailyRecoveryConsumerAcceptance.test.tsx` |
| `any screen › button › 저장 중` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationVisitQuestionCard.test.tsx` |
| `any screen › button › 저장된 검토 다시 확인` | `apps/mobile/src/encounterReview/__tests__/ProtectedEncounterRestore.sqlite.test.tsx` |
| `any screen › button › 저장된 녹음 선택` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerAttachmentOwnership.test.tsx` |
| `any screen › button › 저장된 자막 보기` | `apps/mobile/src/ragConversation/__tests__/ConversationObservedVoiceQuote.test.tsx` |
| `any screen › button › 저장된 질문 다시 불러오기` | `apps/mobile/src/nextVisitQuestions/__tests__/savedQuestionsAppointment.test.tsx` |
| `any screen › button › 저장하기` | `apps/mobile/src/diet/__tests__/MealReviewResponsiveGrid.test.tsx` |
| `any screen › button › 저장한 설명 삭제` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentHistory.sqlite.test.tsx` |
| `any screen › button › 저장한 치료 설명` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `any screen › button › 전사 구간 접기` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `any screen › button › 전사 구간 펼치기` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `any screen › button › 전사 다시 시도` | `apps/mobile/src/recording/__tests__/RecordingTranscriptionFeedback.test.tsx` |
| `any screen › button › 전체 화면으로 내용 보기` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderFrame.test.tsx` |
| `any screen › button › 접기` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `any screen › button › 중단 시작 시뮬레이션` | `apps/mobile/src/recording/__tests__/RecordingScreenProbe.test.tsx` |
| `any screen › button › 중단 종료 시뮬레이션` | `apps/mobile/src/recording/__tests__/RecordingScreenProbe.test.tsx` |
| `any screen › button › 중요 질문으로 표시` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `any screen › button › 진료 요약 다시 시도` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedRecaps.test.tsx` |
| `any screen › button › 질문 {number} 삭제` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `any screen › button › 질문 {number} 아래로 이동` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `any screen › button › 질문 {number} 우선순위` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `any screen › button › 질문 {number} 위로 이동` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `any screen › button › 질문 다시 만들기` | `apps/mobile/src/ragConversation/__tests__/ConversationVisitMemoryControls.test.tsx` |
| `any screen › button › 질문 화면 열기` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `any screen › button › 질병 가능성 만들기` | `apps/mobile/src/routes/overview/OverviewPossibilityRemoval.sqlite.test.tsx` |
| `any screen › button › 첨부 파일 제거` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `any screen › button › 첨부한 {label} 제거` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `any screen › button › 최신 저장 보고서 연결하기` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTaskRecovery.test.tsx` |
| `any screen › button › 취소하고 있어요` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `any screen › button › 치료 선택지 알아보기` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `any screen › button › 캘린더 다시 불러오기` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReloadAfterChangeScreen.test.tsx` |
| `any screen › button › 캘린더 일정 다시 확인` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `any screen › button › 캘린더 접근 허용` | `apps/mobile/src/routes/__tests__/SettingsCalendarPermissionSection.test.tsx` |
| `any screen › button › 파일` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `any screen › button › 파일 준비 전 실패 시뮬레이션` | `apps/mobile/src/recording/__tests__/RecordingProbeScreen.test.tsx` |
| `any screen › button › 하루 전 알림` | `apps/mobile/src/appointmentReminders/__tests__/reminderControlsLayout.test.tsx` |
| `any screen › button › 한눈에` | `apps/mobile/src/ragConversation/__tests__/manualVisitConversationRestore.test.tsx` |
| `any screen › button › 한눈에 탭` | `apps/mobile/src/navigation/__tests__/NavigationMeasuredShortRail.test.tsx` |
| `any screen › button › 한눈에로 돌아가기` | `apps/mobile/src/routes/overview/OverviewInitialAnalysisPanel.test.tsx` |
| `any screen › button › 합성 AI 선택 초기화` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `any screen › button › 합성 ChatGPT 로그아웃 흐름 다시 열기` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `any screen › button › 합성 ChatGPT 로그아웃 흐름 시작` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `any screen › button › 합성 ChatGPT 로그인 복귀 검사` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `any screen › button › 합성 ChatGPT 로그인 취소 검사` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `any screen › button › 합성 검증 도구 열기` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `any screen › button › 합성 질문 생성 완료` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `any screen › button › 화면 보기` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `any screen › button › 확인 중…` | `apps/mobile/src/ragConversation/__tests__/ConversationInterruptionRecovery.test.tsx` |
| `any screen › button › 확인하고 설명 저장` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › button › 힘이 빠짐` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › checkbox › #unified-import-toggle-*` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `any screen › checkbox › #unified-import-toggle-eventKit` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `any screen › checkbox › 건강 앱 기록 선택` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `any screen › checkbox › 중요 질문으로 표시` | `apps/mobile/src/nextVisitQuestions/__tests__/shortQuestionList.test.tsx` |
| `any screen › checkbox › 질문 {number}` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCaveatRender.sqlite.test.tsx` |
| `any screen › checkbox › 캘린더 일정` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `any screen › control › #action-*` | `apps/mobile/src/navigation/__tests__/NavigationScrollEdge.test.tsx` |
| `any screen › control › #conversation` | `apps/mobile/src/dateSelection/__tests__/DateSelectionConversationCallers.test.tsx` |
| `any screen › control › #diet-review-photo-pager-*` | `apps/mobile/src/diet/__tests__/MealReviewResponsiveGrid.test.tsx` |
| `any screen › control › #medical-document-photo-open-fullscreen` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `any screen › control › #medical-document-source-original-image-loading` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `any screen › control › #row-*` | `apps/mobile/src/layout/__tests__/NativeMaterialSwipe.test.tsx` |
| `any screen › control › {hours}시간` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UICombinedDateTime.integration.test.tsx` |
| `any screen › control › {value} BPM` | `apps/mobile/src/routes/overview/OverviewWorkoutDisplayProtection.sqlite.test.tsx` |
| `any screen › control › 연결 관리` | `apps/mobile/src/calendarModelSettings/__tests__/calendarModelSelection.test.tsx` |
| `any screen › control › 저장` | `apps/mobile/src/providers/apiKey/__tests__/apiKeyCalendarCapability.test.tsx` |
| `any screen › control › 저장된 원본 사진` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `any screen › control › 최신 메시지로 이동` | `apps/mobile/src/ragConversation/__tests__/ConversationJumpLatestMotion.test.tsx` |
| `any screen › field › #draft-*` | `apps/mobile/src/navigation/__tests__/NavigationInlineTransition.test.tsx` |
| `any screen › field › #external-evidence-query` | `apps/mobile/src/aiFeatures/__tests__/featureLocalizationRouting.test.tsx` |
| `any screen › field › #rag-conversation-input` | `apps/mobile/src/aiFeatures/__tests__/featureLocalizationRouting.test.tsx` |
| `any screen › field › {label} 검색` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIChoiceChips.integration.test.tsx` |
| `any screen › field › 메뉴 이름 수정` | `apps/mobile/src/diet/__tests__/MealMenuListRow.test.tsx` |
| `any screen › field › 메모` | `apps/mobile/src/layout/__tests__/PillTextInputSurfaceVerification.test.tsx` |
| `any screen › field › 수축기 혈압` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › field › 의료진 답변` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `any screen › field › 이완기 혈압` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `any screen › field › 전사 내용` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `any screen › field › 질문 {number} 이유` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `any screen › field › 질문 {number}의 이유` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `any screen › link › #rag-conversation-message-*` | `apps/mobile/src/ragConversation/__tests__/ConversationArchivedWebOriginalAction.sqlite.test.tsx` |
| `any screen › link › App Store에서 업데이트` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `any screen › link › {brand} 결제 확인` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyIssuanceGuide.test.tsx` |
| `any screen › link › {brand} 프로모션 크레딧 확인` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyIssuanceGuide.test.tsx` |
| `any screen › link › {title} 원본 보기` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `any screen › link › 건강 데이터 연결` | `apps/mobile/src/routes/overview/OverviewDailyRecordStates.sqlite.test.tsx` |
| `any screen › link › 등록한 식사 보기` | `apps/mobile/src/diet/__tests__/MealReviewRoute.test.tsx` |
| `any screen › link › 제공자에서 크레딧 확인` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `any screen › radio › #health-record-medication-option-*` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationDetailScreen.test.tsx` |
| `any screen › radio › #voice-model-*` | `apps/mobile/src/voiceConversation/__tests__/voiceConversationCapability.test.tsx` |
| `any screen › radio › #voice-tool-model-*` | `apps/mobile/src/voiceSettings/__tests__/OpenAiVoiceToolOptions.test.tsx` |
| `any screen › radio › Apple 시스템 음성` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsApiKeyProviders.test.tsx` |
| `any screen › radio › 걷기` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UICompositePlan.integration.test.tsx` |
| `any screen › radio › 약 이름을 확인할 수 없어요.` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailInvalidation.test.tsx` |
| `any screen › radio › 자유 메모` | `apps/mobile/src/layout/__tests__/FilledSelectionGeometry.test.tsx` |
| `any screen › tab › 대화 모델` | `apps/mobile/src/routes/__tests__/SettingsAccountsRouteLayoutOwner.test.tsx` |
| `any screen › tab › 분류 모델` | `apps/mobile/src/routes/__tests__/SettingsAccountsRouteLayoutOwner.test.tsx` |
| `any screen › tab › 선택` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UITabSelections.integration.test.tsx` |
| `any screen › tab › 시작` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIPanelCaptions.integration.test.tsx` |
| `any screen › tab › 음성 모델` | `apps/mobile/src/routes/__tests__/SettingsAccountsRouteLayoutOwner.test.tsx` |
| `appointments › button › #appointment-select-*` | `apps/mobile/src/routes/__tests__/AppointmentManagementRepositoryReturn.test.tsx` |
| `appointments › button › {clinic} 예약 취소` | `apps/mobile/src/routes/__tests__/AppointmentManagementRepositoryReturn.test.tsx` |
| `appointments › button › 수정` | `apps/mobile/src/routes/__tests__/AppointmentManagementRepositoryReturn.test.tsx` |
| `appointments › button › 예약 추가` | `apps/mobile/__tests__/App.test.tsx` |
| `appointments › field › 메모 (선택)` | `apps/mobile/src/routes/__tests__/AppointmentManagementRepositoryReturn.test.tsx` |
| `appointments › field › 병원 또는 진료과` | `apps/mobile/src/routes/__tests__/AppointmentManagementRepositoryReturn.test.tsx` |
| `appointments › field › 예약 날짜` | `apps/mobile/src/routes/__tests__/AppointmentManagementRepositoryReturn.test.tsx` |
| `appointments › field › 예약 시간` | `apps/mobile/src/routes/__tests__/AppointmentManagementRepositoryReturn.test.tsx` |
| `conversation-follow-up › button › #ai-feature-select-provider` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoKeyboardActions.test.tsx` |
| `conversation-follow-up › button › #conversation-open-possibilities` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoKeyboardActions.test.tsx` |
| `conversation-follow-up › button › #daily-report-request` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoKeyboardActions.test.tsx` |
| `conversation-follow-up › button › {category} 기록` | `apps/mobile/src/aiFeatures/integration/__tests__/PersonalSourceSheet.test.tsx` |
| `conversation-follow-up › button › {number}번째 문단의 기록 출처 열기` | `apps/mobile/src/ragConversation/__tests__/ConversationSourceReturnScroll.test.tsx` |
| `conversation-follow-up › button › 대화 목록` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoKeyboardActions.test.tsx` |
| `conversation-follow-up › button › 원문 근거 열기 {label}` | `apps/mobile/src/ragConversation/__tests__/ConversationSourceReturnScroll.test.tsx` |
| `conversation-follow-up › button › 진료 질문 준비하기` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoKeyboardActions.test.tsx` |
| `conversation-follow-up › button › 첨부 항목 선택` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoKeyboardActions.test.tsx` |
| `conversation-follow-up › button › 최신 메시지로 이동` | `apps/mobile/src/ragConversation/__tests__/ConversationSourceReturnScroll.test.tsx` |
| `conversation-follow-up › control › #rag-conversation-cancel` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoRouteLayout.test.tsx` |
| `conversation-follow-up › control › #rag-conversation-send` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoKeyboardActions.test.tsx` |
| `conversation-follow-up › field › 기록에 관해 물어보세요` | `apps/mobile/src/ragConversation/__tests__/ConversationDuoKeyboardActions.test.tsx` |
| `conversation-history › button › #assistant-floating-identity` | `apps/mobile/__tests__/AppConversationHistoryViewport.test.tsx` |
| `conversation-history › button › #conversation-answer-delete-*` | `apps/mobile/__tests__/AppDailyReminderNotificationEntry.test.tsx` |
| `conversation-history › button › #conversation-turn-session-delete-*` | `apps/mobile/__tests__/AppDailyReminderNotificationEntry.test.tsx` |
| `conversation-history › button › 대화 다시 불러오기` | `apps/mobile/__tests__/AppConversationHistoryReadOnlyRetry.test.tsx` |
| `conversation-history › button › 원문 근거 열기 {label}` | `apps/mobile/__tests__/AppConversationHistorySourceLifecycle.test.tsx` |
| `conversation-history › link › 웹 출처 열기 {title}` | `apps/mobile/__tests__/AppPublicWebPresentation.test.tsx` |
| `diet-meal › button › #diet-meal-party` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › #diet-meal-time-edit` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › {subject} 분석` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 간식` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 사진 추가` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 아침` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 야식` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 음식 검색` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 이 사진 빼기` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 인원 직접 선택` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 입력 안 함` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 저녁` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 점심` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › button › 혼자` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-meal › control › 식사 사진 {index}/{count}` | `apps/mobile/src/diet/__tests__/MealDetailRegisteredHeader.sqlite.test.tsx` |
| `diet-menu-analysis › button › 건너뛰기` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisNavigationCompletion.sqlite.test.tsx` |
| `diet-menu-analysis › button › 식단으로 돌아가기` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisNavigationCompletion.sqlite.test.tsx` |
| `disease-hypotheses › button › #ai-feature-select-provider` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › button › #conversation-open-possibilities` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › button › #daily-report-request` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › button › 대화 목록` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › button › 사진 첨부` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › button › 원문 근거 열기 {label}` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › button › 진료 질문 준비하기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › control › #rag-conversation-cancel` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › control › #rag-conversation-send` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `disease-hypotheses › field › 기록에 관해 물어보세요` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `entry › button › #ai-feature-select-provider` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `entry › button › #assistant-floating-identity` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `entry › button › #conversation-open-possibilities` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `entry › button › #daily-report-request` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `entry › button › {category} 기록` | `apps/mobile/src/aiFeatures/integration/__tests__/PersonalToolSourceRoute.test.tsx` |
| `entry › button › 대화 다시 불러오기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowNavigation.test.tsx` |
| `entry › button › 대화 목록` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `entry › button › 원문 근거 열기 {label}` | `apps/mobile/src/aiFeatures/integration/__tests__/ColdConversationSourceNavigation.test.tsx` |
| `entry › button › 진료 질문 준비하기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `entry › button › 첨부 항목 선택` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `entry › control › #rag-conversation-cancel` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `entry › control › #rag-conversation-send` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `entry › field › 기록에 관해 물어보세요` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowRag.test.tsx` |
| `external-evidence › button › #ai-feature-select-provider` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `external-evidence › button › #conversation-open-possibilities` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `external-evidence › button › #daily-report-request` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `external-evidence › button › #external-evidence-publication-*` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceLayoutPolicy.test.tsx` |
| `external-evidence › button › 검색어 보내고 자료 찾기` | `apps/mobile/src/externalMedicalEvidence/__tests__/LiteratureRouteLifecycle.test.tsx` |
| `external-evidence › button › 대화 다시 불러오기` | `apps/mobile/src/aiFeatures/integration/__tests__/DefaultConversationEntry.test.tsx` |
| `external-evidence › button › 대화 목록` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `external-evidence › button › 사진 첨부` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `external-evidence › button › 원문 열기` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceLayoutPolicy.test.tsx` |
| `external-evidence › button › 진료 질문 준비하기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `external-evidence › control › #rag-conversation-send` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `external-evidence › control › AI 선택` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceLayoutPolicy.test.tsx` |
| `external-evidence › field › 기록에 관해 물어보세요` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `external-evidence › field › 예: 수면과 혈압의 관계` | `apps/mobile/src/externalMedicalEvidence/__tests__/LiteratureRouteLifecycle.test.tsx` |
| `generated-report-detail › button › #generated-report-*` | `apps/mobile/src/routes/__tests__/SavedReportDocumentPageCoverage.sqlite.test.tsx` |
| `generated-report-detail › button › 건강 기록` | `apps/mobile/src/routes/__tests__/RecentLegacySummaryRetained.sqlite.test.tsx` |
| `generated-report-detail › button › 근거 {count}개 더 보기` | `apps/mobile/src/routes/__tests__/GeneratedReportPublicProtection.sqlite.test.tsx` |
| `generated-report-detail › button › 기록 출처 {number} 열기` | `apps/mobile/src/routes/__tests__/SavedDailyReportSourceParity.sqlite.test.tsx` |
| `generated-report-detail › button › 기록 출처 확인` | `apps/mobile/src/routes/__tests__/SavedDailyReportSourceParity.sqlite.test.tsx` |
| `generated-report-detail › button › 다시 확인` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportPullRefresh.test.tsx` |
| `generated-report-detail › button › 원본 질병 가능성을 기억에 보관하기` | `apps/mobile/src/routes/__tests__/GeneratedPossibilityDetailDeletion.sqlite.test.tsx` |
| `generated-report-detail › button › 통계 출처 {number} 근거 원본 {count}건` | `apps/mobile/src/routes/__tests__/SavedDailyReportSourceParity.sqlite.test.tsx` |
| `generated-report-detail › control › #navigation-route-refresh` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportPullRefresh.test.tsx` |
| `generated-report-detail › link › #generated-report-*` | `apps/mobile/src/routes/__tests__/GeneratedReportPublicProtection.sqlite.test.tsx` |
| `generated-report-source › tab › #ai-feature-source-section-*` | `apps/mobile/src/generatedReports/__tests__/StandaloneHealthSummarySource.sqlite.test.tsx` |
| `generated-report-source › tab › {label} 측정 출처 {index}` | `apps/mobile/src/generatedReports/__tests__/StandaloneHealthSummarySource.sqlite.test.tsx` |
| `generated-reports › button › #generated-report-*` | `apps/mobile/src/routes/__tests__/RecentConversationPossibility.sqlite.test.tsx` |
| `generated-reports › button › 더 보기` | `apps/mobile/src/routes/__tests__/GeneratedReportStackRetention.test.tsx` |
| `generated-reports › control › #generated-report-swipe-*` | `apps/mobile/src/routes/__tests__/RecentConversationPossibility.sqlite.test.tsx` |
| `health-records › button › 건강 데이터 설정 열기` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 걷기 평균 심박수` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 걸음 수` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 기타` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 다시 불러오기` | `apps/mobile/__tests__/App.unifiedImport.test.tsx` |
| `health-records › button › 수면` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 심박수` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 안정 시 심박수` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 약 및 복용` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 운동` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 자세히 보기` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 전체` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 체중` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records › button › 측정값 상세 보기` | `apps/mobile/__tests__/AppBloodPressure.test.tsx` |
| `health-records › button › 혈압` | `apps/mobile/src/navigation/__tests__/HealthRecordsHeadingRailTransition.test.tsx` |
| `health-records-detail › button › 다시 불러오기` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailRegisteredRetry.test.tsx` |
| `health-records-detail › button › 이전 기록 더 보기` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailRegisteredRetry.test.tsx` |
| `health-records-detail › radio › 1개월` | `apps/mobile/src/routes/__tests__/HealthRecordsDetailRouteAdaptiveLayout.test.tsx` |
| `health-records-detail › radio › 1년` | `apps/mobile/src/routes/__tests__/HealthRecordsDetailRouteAdaptiveLayout.test.tsx` |
| `health-records-detail › radio › 3개월` | `apps/mobile/src/routes/__tests__/HealthRecordsDetailRouteAdaptiveLayout.test.tsx` |
| `health-records-detail › radio › 6개월` | `apps/mobile/src/routes/__tests__/HealthRecordsDetailRouteAdaptiveLayout.test.tsx` |
| `health-records-detail › radio › 전체` | `apps/mobile/src/routes/__tests__/HealthRecordsDetailRouteAdaptiveLayout.test.tsx` |
| `manual-history › button › #saved-memory-entry-*` | `apps/mobile/src/routes/__tests__/SavedMemoryCommittedChange.sqlite.test.tsx` |
| `manual-history › button › 다시 시도` | `apps/mobile/src/routes/__tests__/SavedMemoryDetailCommitFailedRead.sqlite.test.tsx` |
| `manual-history › control › #saved-memory-swipe-*` | `apps/mobile/src/routes/__tests__/SavedMemoryCommittedChange.sqlite.test.tsx` |
| `medical › button › #classification-result-notice` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `medical › button › #classification-result-row` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `medical › button › 다시 분류하기` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `medical › button › 분류된 일정 목록으로 돌아가기` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationLayout.test.tsx` |
| `medical › button › 선택한 AI로 분류` | `apps/mobile/__tests__/AppMedicalAppointmentNavigation.test.tsx` |
| `medical › button › 캘린더 설정 열기` | `apps/mobile/__tests__/AppMedicalAppointmentNavigation.test.tsx` |
| `medical-document-detail › button › 검사일 선택` | `apps/mobile/src/routes/__tests__/RecordsPushedDocumentBack.test.tsx` |
| `medical-document-detail › button › 기록 삭제` | `apps/mobile/src/routes/__tests__/IndexedRecentDocumentOwner.sqlite.test.tsx` |
| `medical-document-detail › button › 다시 시도` | `apps/mobile/src/routes/__tests__/ImportedMedicalDocumentThumbnailReturn.test.tsx` |
| `medical-document-detail › button › 문서 목록으로` | `apps/mobile/src/routes/__tests__/IndexedRecentDocumentOwner.sqlite.test.tsx` |
| `medical-document-detail › button › 원본 파일 열기` | `apps/mobile/src/routes/__tests__/IndexedRecentDocumentOwner.sqlite.test.tsx` |
| `medical-documents › button › #medical-document-source-*` | `apps/mobile/src/routes/__tests__/ImportedMedicalDocumentProtectedThumbnails.sqlite.test.tsx` |
| `medical-documents › button › 다시 시도` | `apps/mobile/src/routes/__tests__/ImportedMedicalDocuments.sqlite.test.tsx` |
| `medical-documents › control › #medical-document-swipe-*` | `apps/mobile/src/routes/__tests__/ImportedMedicalDocumentProtectedThumbnails.sqlite.test.tsx` |
| `medical-manual › button › #appointment-select-*` | `apps/mobile/__tests__/AppMedicalManualGuard.test.tsx` |
| `medical-manual › button › {clinic} 예약 취소` | `apps/mobile/__tests__/AppMedicalManualGuard.test.tsx` |
| `medical-manual › button › 수정` | `apps/mobile/__tests__/AppMedicalManualGuard.test.tsx` |
| `medical-manual › button › 예약 추가` | `apps/mobile/__tests__/AppMedicalManualGuard.test.tsx` |
| `medical-manual › field › 메모 (선택)` | `apps/mobile/__tests__/AppMedicalManualGuard.test.tsx` |
| `medical-manual › field › 병원 또는 진료과` | `apps/mobile/__tests__/AppMedicalManualGuard.test.tsx` |
| `medical-manual › field › 예약 날짜` | `apps/mobile/__tests__/AppMedicalManualGuard.test.tsx` |
| `medical-manual › field › 예약 시간` | `apps/mobile/__tests__/AppMedicalManualGuard.test.tsx` |
| `overview-daily-summary › button › #assistant-floating-identity` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › button › 기록 출처 {number} 열기` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › button › 기록 출처 확인` | `apps/mobile/src/routes/overview/OverviewDailyRegisteredTitle.sqlite.test.tsx` |
| `overview-daily-summary › button › 다시 분석하기` | `apps/mobile/src/routes/overview/OverviewDailyRegisteredTitle.sqlite.test.tsx` |
| `overview-daily-summary › button › 대화 목록` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › button › 오류 안내 닫기` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › button › 첨부 항목 선택` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › button › 통계 출처 {number} 근거 원본 {count}건` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › control › #conversation-message-body` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › control › #rag-conversation-cancel` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › control › #rag-conversation-send` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-daily-summary › field › 기록에 관해 물어보세요` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `overview-disease-possibilities › button › #assistant-floating-identity` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-disease-possibilities › button › 건강 기록` | `apps/mobile/src/routes/overview/OverviewLiveResearchPossibility.sqlite.test.tsx` |
| `overview-disease-possibilities › button › 다시 시도` | `apps/mobile/__tests__/AppOverviewEmptyReportWidgets.sqlite.test.tsx` |
| `overview-disease-possibilities › button › 대화 목록` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-disease-possibilities › button › 분석 중` | `apps/mobile/src/routes/overview/OverviewLiveResearchPossibility.sqlite.test.tsx` |
| `overview-disease-possibilities › button › 분석하기` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-disease-possibilities › button › 음성 대화 시작` | `apps/mobile/__tests__/AppOverviewEmptyReportWidgets.sqlite.test.tsx` |
| `overview-disease-possibilities › button › 첨부 항목 선택` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-disease-possibilities › control › #rag-conversation-cancel` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-disease-possibilities › control › #rag-conversation-send` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-disease-possibilities › field › 기록에 관해 물어보세요` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-health-summary › button › #assistant-floating-identity` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-health-summary › button › #health-pattern-source-*` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `overview-health-summary › button › {exposure}에 따라 그날 밤 {outcome}에는 어떤 차이가 있었나요?` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `overview-health-summary › button › 같은 날의 {exposure}에 따라 {outcome}에는 어떤 차이가 있었나요?` | `apps/mobile/src/routes/overview/OverviewPatternSourceSheet.sqlite.test.tsx` |
| `overview-health-summary › button › 근거 {count}개 더 보기` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `overview-health-summary › button › 기록이 있는 밤의 평균 수면 시간은 얼마였나요?` | `apps/mobile/src/routes/overview/OverviewPatternSourceSheet.sqlite.test.tsx` |
| `overview-health-summary › button › 다른 질문 보기` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `overview-health-summary › button › 대화 목록` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-health-summary › button › 음성 대화 시작` | `apps/mobile/__tests__/AppOverviewEmptyReportWidgets.sqlite.test.tsx` |
| `overview-health-summary › button › 첨부 항목 선택` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-health-summary › button › 평일과 주말의 {outcome}, 차이가 있었나요?` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `overview-health-summary › control › #rag-conversation-cancel` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-health-summary › control › #rag-conversation-send` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-health-summary › field › 기록에 관해 물어보세요` | `apps/mobile/src/routes/overview/OverviewPushedReportChrome.test.tsx` |
| `overview-health-summary › tab › 최근 {weeks}주` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `overview-metric-selection › adjustable › {metric} 순서 변경` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-metric-selection › button › 저장` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-metric-selection › button › 취소` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-metric-selection › checkbox › 걸음수` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-metric-selection › checkbox › 수면` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-metric-selection › checkbox › 심박수` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-metric-selection › checkbox › 운동` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-metric-selection › checkbox › 체중` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-metric-selection › checkbox › 혈압` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `overview-recent-changes › button › #overview-recent-change-source-*` | `apps/mobile/src/routes/overview/OverviewRecentChangesSources.sqlite.test.tsx` |
| `provider-selection › button › #ai-feature-select-provider` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › button › #conversation-open-possibilities` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › button › #daily-report-request` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › button › #next-visit-provider-select` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `provider-selection › button › #provider-selection-cancel` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowNavigation.test.tsx` |
| `provider-selection › button › AI 선택` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `provider-selection › button › AI 선택 또는 변경` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `provider-selection › button › ChatGPT 계정 관리` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `provider-selection › button › ChatGPT 계정 상태를 확인하고 있어요.` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `provider-selection › button › ChatGPT 로그인` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowNavigation.test.tsx` |
| `provider-selection › button › ChatGPT 로그인 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `provider-selection › button › ChatGPT 로그인 취소` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowNavigation.test.tsx` |
| `provider-selection › button › 근거 1개 보기` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `provider-selection › button › 근거 열기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `provider-selection › button › 대화 다시 불러오기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowNavigation.test.tsx` |
| `provider-selection › button › 대화 목록` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › button › 뒤로` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `provider-selection › button › 사진 첨부` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveOperations.test.tsx` |
| `provider-selection › button › 새 질문 추천 받기` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `provider-selection › button › 저장` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `provider-selection › button › 진료 질문 준비하기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › button › 질문 만들기` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `provider-selection › button › 질문 편집` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `provider-selection › button › 첨부 항목 선택` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › control › #rag-conversation-cancel` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › control › #rag-conversation-send` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › field › 기록에 관해 물어보세요` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider-selection › radio › #provider-option-*` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `recording › button › 기록 다시 저장` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › button › 녹음 및 동의 안내` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › button › 녹음 시작` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › button › 녹음 완료 및 저장` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › button › 녹음 일시 정지` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › button › 다시 시도` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › button › 새 녹음` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › button › 원본 음성 내보내기` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › button › 저장된 녹음` | `apps/mobile/__tests__/AppSharedNavigation.test.tsx` |
| `recording › button › 최신 전사 텍스트 내보내기` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording › checkbox › #recording-consent` | `apps/mobile/src/recording/__tests__/NavigationLeaveState.test.tsx` |
| `recording-review › button › #encounter-select-*` | `apps/mobile/src/encounterReview/__tests__/RecordingReviewRoute.test.tsx` |
| `recording-review › button › 녹음 내보내기` | `apps/mobile/src/routes/__tests__/RecentRecordsRightRailLifecycle.test.tsx` |
| `recording-review › button › 녹음 전체 듣기` | `apps/mobile/src/routes/__tests__/RecentRecordsRightRailLifecycle.test.tsx` |
| `recording-review › button › 이 녹음 전사하기` | `apps/mobile/__tests__/AppSavedRecordingNavigation.test.tsx` |
| `recording-review › button › 재생 중지` | `apps/mobile/src/routes/__tests__/RecentRecordingDetailRefresh.test.tsx` |
| `recording-review › button › 전사` | `apps/mobile/src/routes/__tests__/RecentRecordsRightRailLifecycle.test.tsx` |
| `recording-review › control › #navigation-route-refresh` | `apps/mobile/src/routes/__tests__/RecentRecordingDetailRefresh.test.tsx` |
| `recording-review › field › 약물 언급 설명` | `apps/mobile/src/encounterReview/__tests__/RecordingReviewRoute.test.tsx` |
| `recording-review › field › 후보 내용` | `apps/mobile/src/encounterReview/__tests__/RecordingReviewRoute.test.tsx` |
| `root diet › button › #diet-week-day-*` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root diet › button › {date} 오늘` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root diet › button › {date}, 기록 있음` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root diet › button › {slot}, {time}{menu}{energy}{party}, 사진 {count}장` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root diet › button › {year}년 {month}월` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root diet › button › 다음 날` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root diet › button › 식사를 지웠어요. 실행 취소` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root diet › button › 오늘 사진 분류` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root diet › button › 이전 날` | `apps/mobile/e2e/__tests__/pageActionPlacesProbe.test.tsx` |
| `root overview › adjustable › #overview-metric-summary-*` | `apps/mobile/__tests__/AppStartupStepsContinuation.sqlite.test.tsx` |
| `root overview › adjustable › {title}. {date} 마지막 측정. {reading}. {time}.` | `apps/mobile/__tests__/AppOverviewBloodPressureClockRefocus.sqlite.test.tsx` |
| `root overview › adjustable › 걸음수` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `root overview › adjustable › 수면` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › adjustable › 운동` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `root overview › adjustable › 체중` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `root overview › adjustable › 평균 심박수` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › button › #assistant-floating-identity` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › button › #conversation-message-body` | `apps/mobile/__tests__/OverviewGeneratorSession.test.tsx` |
| `root overview › button › 건강 데이터 연결` | `apps/mobile/src/routes/__tests__/OverviewMetricSelectionNavigation.test.tsx` |
| `root overview › button › 건강 패턴 찾기` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › button › 근거 1개 보기` | `apps/mobile/__tests__/AppOverviewVisitPeriodScope.sqlite.test.tsx` |
| `root overview › button › 기록 출처 확인` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `root overview › button › 다시 불러오기` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › button › 다시 시도` | `apps/mobile/__tests__/OverviewSavedVisitPresentation.test.tsx` |
| `root overview › button › 대화 목록` | `apps/mobile/src/routes/overview/OverviewRootKeyboardGap.test.tsx` |
| `root overview › button › 만드는 중` | `apps/mobile/__tests__/AppOverviewVisitPeriodScope.sqlite.test.tsx` |
| `root overview › button › 분석하기` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › button › 선택한 질문 저장` | `apps/mobile/__tests__/AppOverviewVisitPeriodScope.sqlite.test.tsx` |
| `root overview › button › 식단 보기` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › button › 식단 추가` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › button › 오류 안내 닫기` | `apps/mobile/__tests__/AppConversationHistoryReadOnlyRetry.test.tsx` |
| `root overview › button › 음성 대화 시작` | `apps/mobile/__tests__/AppOverviewEmptyReportWidgets.sqlite.test.tsx` |
| `root overview › button › 일일 요약 만들기` | `apps/mobile/__tests__/AppStartupStepsContinuation.sqlite.test.tsx` |
| `root overview › button › 자세히 보기` | `apps/mobile/src/routes/overview/OverviewDailySharedRoute.sqlite.test.tsx` |
| `root overview › button › 진료 질문 만들기` | `apps/mobile/__tests__/OverviewSavedVisitPresentation.test.tsx` |
| `root overview › button › 질문 {number} 세부 수정` | `apps/mobile/__tests__/AppOverviewVisitPeriodScope.sqlite.test.tsx` |
| `root overview › button › 질병 가능성` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › button › 첨부 항목 선택` | `apps/mobile/src/routes/overview/OverviewRootKeyboardGap.test.tsx` |
| `root overview › button › 최근 달라진 점` | `apps/mobile/src/routes/overview/OverviewRecentChangesNavigation.test.tsx` |
| `root overview › button › 편집` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › checkbox › 질문 {number} 저장 선택` | `apps/mobile/__tests__/AppOverviewVisitPeriodScope.sqlite.test.tsx` |
| `root overview › control › #conversation-message-body` | `apps/mobile/__tests__/AppConversationHistoryReadOnlyRetry.test.tsx` |
| `root overview › control › #inline-visit-check-badge-*` | `apps/mobile/__tests__/AppOverviewVisitPeriodScope.sqlite.test.tsx` |
| `root overview › control › #overview-widget-card-gesture-*` | `apps/mobile/__tests__/AppConversationEntry.test.tsx` |
| `root overview › control › #rag-conversation-cancel` | `apps/mobile/__tests__/AppOverviewVisitPeriodScope.sqlite.test.tsx` |
| `root overview › control › #rag-conversation-send` | `apps/mobile/src/routes/overview/OverviewRootKeyboardGap.test.tsx` |
| `root overview › control › {value} kg` | `apps/mobile/__tests__/AppOverviewBodyMassClockRefocus.sqlite.test.tsx` |
| `root overview › control › {value}걸음` | `apps/mobile/__tests__/AppStartupStepsContinuation.sqlite.test.tsx` |
| `root overview › field › 기록에 관해 물어보세요` | `apps/mobile/src/routes/overview/OverviewRootKeyboardGap.test.tsx` |
| `root overview › link › 일정 보기` | `apps/mobile/__tests__/AppHealthKitAutoSync.test.tsx` |
| `root records › button › #medical-document-source-*` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › #records-open-saved-research` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › #records-recent-source-*` | `apps/mobile/src/routes/__tests__/RecentRecordsWriterSettlement.sqlite.test.tsx` |
| `root records › button › 가져온 건강 기록` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › 가져온 의료 문서` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › 검사일 선택` | `apps/mobile/src/routes/__tests__/MedicalDocumentContinuousPage.test.tsx` |
| `root records › button › 기억` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › 다시 시도` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › 대화에서 생성한 자료` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › 사진에서 의료 문서 가져오기` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › 일정` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › 저장된 녹음` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root records › button › 파일에서 의료 문서 가져오기` | `apps/mobile/src/routes/__tests__/RecordsReadDiagnosticFallback.sqlite.test.tsx` |
| `root settings › button › #settings-open-permissions-and-sync` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteAdaptive.test.tsx` |
| `root settings › button › 개인정보 처리방침` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 권한 및 동기화` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 기능별 모델` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 기억` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 데이터 출처` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 도구` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 모든 데이터 지우기` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 식단` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 알림` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 외부 제공자` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `root settings › button › 화면 모드` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `saved-memory-detail › button › 기록 삭제` | `apps/mobile/src/routes/__tests__/RecentManualMemoryTap.sqlite.test.tsx` |
| `saved-memory-detail › button › 기준일 입력하기` | `apps/mobile/src/memory/__tests__/SavedManualHistoryLeave.test.tsx` |
| `saved-memory-detail › button › 이 기록 수정하기` | `apps/mobile/src/routes/__tests__/RecentManualMemoryTap.sqlite.test.tsx` |
| `saved-memory-detail › field › 상세 내용` | `apps/mobile/src/memory/__tests__/SavedManualHistoryLeave.test.tsx` |
| `saved-memory-detail › field › 수정 사유 (선택)` | `apps/mobile/src/memory/__tests__/SavedManualHistoryLeave.test.tsx` |
| `saved-memory-detail › field › 제목` | `apps/mobile/src/memory/__tests__/SavedManualHistoryLeave.test.tsx` |
| `saved-memory-detail › radio › 복용약 관련 내용` | `apps/mobile/src/memory/__tests__/SavedManualHistoryLeave.test.tsx` |
| `saved-memory-detail › radio › 시술 또는 수술` | `apps/mobile/src/memory/__tests__/SavedManualHistoryLeave.test.tsx` |
| `saved-memory-detail › radio › 진단 또는 과거 병력` | `apps/mobile/src/memory/__tests__/SavedManualHistoryLeave.test.tsx` |
| `saved-recordings › button › #recording-details-*` | `apps/mobile/src/navigation/__tests__/RegisteredActionConsumerHeadings.sqlite.test.tsx` |
| `saved-recordings › button › 공유` | `apps/mobile/src/routes/__tests__/SavedRecordingsRouteAdaptive.test.tsx` |
| `saved-recordings › button › 녹음 시작` | `apps/mobile/src/navigation/__tests__/RegisteredActionConsumerHeadings.sqlite.test.tsx` |
| `saved-recordings › button › 녹음 전체 듣기` | `apps/mobile/src/navigation/__tests__/RegisteredActionConsumerHeadings.sqlite.test.tsx` |
| `saved-recordings › button › 다시 시도` | `apps/mobile/__tests__/AppOverviewMetricRefocus.sqlite.test.tsx` |
| `saved-recordings › button › 삭제` | `apps/mobile/src/routes/__tests__/SavedRecordingsRouteAdaptive.test.tsx` |
| `saved-recordings › control › #recording-library-item-*` | `apps/mobile/src/navigation/__tests__/RegisteredActionConsumerHeadings.sqlite.test.tsx` |
| `schedule › button › #calendar-day-*` | `apps/mobile/src/calendar/__tests__/SchedulePinnedRouteHeaderActions.test.tsx` |
| `schedule › button › #schedule-event-bar-*` | `apps/mobile/__tests__/AppScheduleGuard.test.tsx` |
| `schedule › button › {date} 오늘` | `apps/mobile/src/calendar/__tests__/SchedulePinnedRouteHeaderActions.test.tsx` |
| `schedule › button › 다른 일정 고르기` | `apps/mobile/__tests__/AppScheduleGuard.test.tsx` |
| `schedule › button › 다음 외래 방문으로 확인` | `apps/mobile/__tests__/AppScheduleGuard.test.tsx` |
| `schedule › button › 변경 내용 확인` | `apps/mobile/__tests__/App.unifiedImport.test.tsx` |
| `schedule › button › 예약 관리` | `apps/mobile/src/calendar/__tests__/SchedulePinnedRouteHeaderActions.test.tsx` |
| `schedule › button › 일정 분류` | `apps/mobile/src/calendar/__tests__/SchedulePinnedRouteHeaderActions.test.tsx` |
| `schedule › button › 저장 중…` | `apps/mobile/__tests__/AppScheduleGuard.test.tsx` |
| `settings-account-chatgpt › button › ChatGPT 계정 {accountNumber} 로그아웃` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-account-chatgpt › button › ChatGPT 계정 상태를 확인하고 있어요.` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-account-chatgpt › button › ChatGPT 로그인` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-account-chatgpt › button › ChatGPT 로그인 취소` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-account-chatgpt › link › 개인정보 처리방침` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-account-chatgpt › link › 제공자에서 사용량 확인` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-account-chatgpt › radio › ChatGPT 계정 {accountNumber}` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-account-gemini-api › button › 연결` | `apps/mobile/src/routes/__tests__/SettingsExternalProvidersRail.test.tsx` |
| `settings-account-gemini-api › field › #gemini-*` | `apps/mobile/src/routes/__tests__/SettingsExternalProvidersRail.test.tsx` |
| `settings-account-gemini-api › link › 키 발급 페이지` | `apps/mobile/src/routes/__tests__/SettingsExternalProvidersRail.test.tsx` |
| `settings-accounts › button › #settings-external-provider-*` | `apps/mobile/src/routes/__tests__/SettingsExternalProvidersRail.test.tsx` |
| `settings-delete-data › button › 모두 지우기` | `apps/mobile/__tests__/AppDeleteAllData.sqlite.test.tsx` |
| `settings-diet › button › {title} 정보` | `apps/mobile/src/routes/__tests__/SettingsDietRoute.sqlite.test.tsx` |
| `settings-diet › button › 모델 설정 열기` | `apps/mobile/src/routes/__tests__/SettingsDietRoute.sqlite.test.tsx` |
| `settings-diet › button › 식사를 등록할 때 메뉴 자동 분석` | `apps/mobile/src/routes/__tests__/SettingsDietRoute.sqlite.test.tsx` |
| `settings-display-mode › radio › 다크 모드` | `apps/mobile/__tests__/AppDisplayMode.test.tsx` |
| `settings-display-mode › radio › 라이트 모드` | `apps/mobile/__tests__/AppDisplayMode.test.tsx` |
| `settings-display-mode › radio › 시스템` | `apps/mobile/__tests__/AppDisplayMode.test.tsx` |
| `settings-memory › button › {title} 정보` | `apps/mobile/src/routes/__tests__/SettingsPrivacyAutomaticMemory.test.tsx` |
| `settings-notifications › button › {title} 정보` | `apps/mobile/src/routes/__tests__/SettingsRightRailLifecycle.test.tsx` |
| `settings-notifications › button › 다시 시도` | `apps/mobile/src/routes/__tests__/SettingsRightRailLifecycle.test.tsx` |
| `settings-notifications › button › 시간 선택` | `apps/mobile/src/routes/__tests__/SettingsRightRailLifecycle.test.tsx` |
| `settings-notifications › switch › 답변 알림 받기` | `apps/mobile/src/routes/__tests__/SettingsRightRailLifecycle.test.tsx` |
| `settings-notifications › switch › 알림에 답변 내용 표시` | `apps/mobile/src/routes/__tests__/SettingsRightRailLifecycle.test.tsx` |
| `settings-notifications › switch › 일일 보고서 알림 켜기` | `apps/mobile/src/routes/__tests__/SettingsRightRailLifecycle.test.tsx` |
| `settings-privacy › button › #privacy-open-system-settings` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `settings-privacy › button › {title} 정보` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `settings-privacy › button › 동기화` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › button › 동기화 중…` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRouteAdaptiveLayout.test.tsx` |
| `settings-privacy › button › 지금 백업` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 걷기 평균 심박수` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 걸음 수` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 수면` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 심박수` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 안정 시 심박수` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 약 및 복용 기록` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 운동` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 체중` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › checkbox › 혈압` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteAdaptive.test.tsx` |
| `settings-privacy › switch › 자동 백업` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteAdaptive.test.tsx` |
| `settings-privacy-policy › link › #privacy-notice-link-*` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings-provider › button › {provider} 모델 새로고침` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-provider › button › 개인정보 국외 이전 안내 전문 보기` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-provider › button › 개인정보 처리방침 전문 보기` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-provider › button › 도구 호출 모델` | `apps/mobile/src/routes/__tests__/OwnedRecentMemory.test.tsx` |
| `settings-provider › button › 모델` | `apps/mobile/src/routes/__tests__/OwnedRecentMemory.test.tsx` |
| `settings-provider › button › 목소리` | `apps/mobile/src/routes/__tests__/OwnedRecentMemory.test.tsx` |
| `settings-provider › button › 목소리 언어` | `apps/mobile/src/routes/__tests__/OwnedRecentMemory.test.tsx` |
| `settings-provider › button › 외부 전송 동의 내역 지우기` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-provider › button › 저장` | `apps/mobile/src/routes/__tests__/SettingsReactRailBack.test.tsx` |
| `settings-provider › button › 제공자` | `apps/mobile/src/routes/__tests__/OwnedRecentMemory.test.tsx` |
| `settings-provider › checkbox › #unified-consent-overseas-transfer-checkbox` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `settings-provider › checkbox › #unified-consent-privacy-policy-checkbox` | `apps/mobile/__tests__/AppProviderAccountNavigation.test.tsx` |
| `sheet AppearanceEditor › button › 설정하고 시작하기` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet AppearanceEditor › button › 저장` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet AppearanceEditor › button › 취소` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet AppearanceEditor › field › 비서 이름` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet AppearanceEditor › radio › 기본` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet AppearanceEditor › radio › 별` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet AppearanceEditor › radio › 잎` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet AppearanceEditor › radio › 햇살` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `sheet ArchivedPairedDetailModal › button › 닫기` | `apps/mobile/src/ragConversation/__tests__/ArchivedPairedDetails.sqlite.test.tsx` |
| `sheet ClassificationReaderFrame › button › #medical-appointment-import` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderFrame.test.tsx` |
| `sheet ClassificationReaderFrame › button › 다음 페이지` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderPaging.test.tsx` |
| `sheet ClassificationReaderFrame › button › 선택한 AI로 분류` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderCloseBand.test.tsx` |
| `sheet ClassificationReaderFrame › button › 이전 페이지` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderPaging.test.tsx` |
| `sheet ClassificationReaderFrame › button › 확대 화면 닫기` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderFrame.test.tsx` |
| `sheet ConversationA2UIModalView › button › 닫기` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIModal.test.tsx` |
| `sheet ConversationPhotoConsent › button › 동의하고 계속` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `sheet ConversationPhotoConsent › button › 취소` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › #conversation-*-remove` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerWarningBudget.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › #generated-material-option-*` | `apps/mobile/src/ragConversation/__tests__/GeneratedPatternPicker.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › #recording-details-*` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerAttachmentOwnership.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 1개월` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 1년` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 1주일` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 걷기 평균 심박수` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 걸음 수` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 기타` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 닫기` | `apps/mobile/src/ragConversation/__tests__/ConversationReferencePickerSheet.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 선택 해제` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 선택한 기록 첨부` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 수면` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 심박수` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 안정 시 심박수` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 약 및 복용` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 오늘` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 운동` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 임시 사진 정리 다시 시도` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerPhotoAccessoryBudget.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 전체` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 직접 지정` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 첨부 사진 전체 화면으로 보기` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerWarningBudget.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 첨부 사진 제거` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerWarningBudget.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 체중` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationReferencePickerSheet › button › 혈압` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `sheet ConversationSessionDeletionPreviewModal › button › #conversation-session-delete-confirm` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionFocusAndGuards.sqlite.test.tsx` |
| `sheet ConversationSessionDeletionPreviewModal › button › 닫기` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionFocusAndGuards.sqlite.test.tsx` |
| `sheet DayClassificationSheet › button › {number}번 사진 다시 시도 {time}` | `apps/mobile/src/diet/__tests__/DayClassification.test.tsx` |
| `sheet DayClassificationSheet › button › 받은 사진 {count}장만 등록 검토` | `apps/mobile/src/diet/__tests__/DayClassification.test.tsx` |
| `sheet DayClassificationSheet › button › 실패한 항목 다시 시도` | `apps/mobile/src/diet/__tests__/DayClassification.test.tsx` |
| `sheet DayClassificationSheet › button › 취소` | `apps/mobile/src/diet/__tests__/DayClassification.test.tsx` |
| `sheet FullScreenPhotoViewer › button › #diet-meal-photo-*` | `apps/mobile/src/diet/__tests__/MealDetailStampedPhoto.test.tsx` |
| `sheet FullScreenPhotoViewer › button › 사진 닫기` | `apps/mobile/src/layout/__tests__/ModalRailKeyboardRelease.test.tsx` |
| `sheet FullScreenPhotoViewer › button › 이 사진 빼기` | `apps/mobile/src/layout/__tests__/FullScreenPhotoViewer.test.tsx` |
| `sheet FullScreenPhotoViewer › button › 전체 화면 닫기` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentPhotoFullScreen.test.tsx` |
| `sheet InferenceDisclosureSheet › button › #inference-disclosure-close` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureOpenRows.test.tsx` |
| `sheet InferenceDisclosureSheet › button › #inference-disclosure-group-*` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `sheet InferenceDisclosureSheet › button › #inference-disclosure-vendor-line` | `apps/mobile/src/diet/__tests__/geminiDietSelectionDispatch.test.tsx` |
| `sheet InferenceDisclosureSheet › button › API 사용료가 따로 발생할 수 있어요. 기능별 모델의 통합 동의에서 지울 수 있어요.` | `apps/mobile/src/agent/execution/__tests__/callRowTargets.test.tsx` |
| `sheet InferenceDisclosureSheet › button › {kinds}. 사진에 보이는 사람, 장소, 글자도 전송돼요.` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentSingleTap.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 개인정보 국외 이전 안내 전문 보기` | `apps/mobile/src/agent/execution/__tests__/OverseasTransferSheetChoice.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 계속 적용돼요. 모델 설정에서 철회할 수 있어요.` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 동의 없이 요약하기` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 동의하고 요약하기` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 동의하고 전송` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 새 검색 동의 없이 저장` | `apps/mobile/src/providers/selection/__tests__/InactiveSearchAuthorityReview.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 전송 내용 확인` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 취소` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `sheet InferenceDisclosureSheet › button › 통합 동의` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `sheet InferenceDisclosureSheet › checkbox › #inference-disclosure-overseas-transfer-checkbox` | `apps/mobile/src/agent/execution/__tests__/OverseasTransferSheetChoice.test.tsx` |
| `sheet InferenceDisclosureSheet › control › 취소` | `apps/mobile/src/calendarModelSettings/__tests__/calendarModelSelection.test.tsx` |
| `sheet InferenceDisclosureSheet › control › 통합 동의` | `apps/mobile/src/calendarModelSettings/__tests__/calendarModelSelection.test.tsx` |
| `sheet MealFoodEditor › button › #diet-food-editor-back` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › #diet-food-search-close` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealFoodEditor › button › 1인분` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › {portion}인분` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › {value}킬로칼로리` | `apps/mobile/src/diet/__tests__/MealNutritionLinkModalOwnership.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › ‘{name}’ 그대로 추가` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealFoodEditor › button › 내 음식 삭제` | `apps/mobile/src/diet/__tests__/MealDetailNutritionEditRail.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 내 음식 수정` | `apps/mobile/src/diet/__tests__/mealPrefilledFoodFilter.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 내 음식에도 저장` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 다시 시도` | `apps/mobile/src/diet/__tests__/mealFoodPortionEditing.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 뒤로` | `apps/mobile/src/diet/__tests__/SavedNutritionContextualRail.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 양 단위` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 영양 정보 수정` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 이번 식사에만 넣기` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 이전 화면으로 돌아가기` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `sheet MealFoodEditor › button › 인원 직접 선택` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 저장` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › button › 직접 입력` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealFoodEditor › button › 혼자` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › field › 기준량` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `sheet MealFoodEditor › field › 내가 먹은 양` | `apps/mobile/src/diet/__tests__/mealFoodLegacySharing.sqlite.test.tsx` |
| `sheet MealFoodEditor › field › 양` | `apps/mobile/src/diet/__tests__/MealDetailNutritionRows.sqlite.test.tsx` |
| `sheet MealFoodEditor › field › 음식 검색` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealFoodEditor › field › 음식 이름` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `sheet MealFoodEditor › tab › 가공식품` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealFoodEditor › tab › 내 음식` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealFoodEditor › tab › 원재료` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealFoodEditor › tab › 음식` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealFoodEditor › tab › 전체` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `sheet MealPartyPicker › button › 완료` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `sheet MealPartyPicker › button › 취소` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `sheet MealTimeSection › button › 이 시각으로 저장` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `sheet MealTimeSection › button › 취소` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `sheet OverviewDailyReportDetail › button › ‹ 한눈에` | `apps/mobile/src/routes/overview/OverviewDailyRegenerationAction.test.tsx` |
| `sheet OverviewDailyReportDetail › button › 기록 출처 확인` | `apps/mobile/src/routes/overview/OverviewDailyReportRefreshKeep.sqlite.test.tsx` |
| `sheet OverviewDailyReportDetail › button › 다시 분석하기` | `apps/mobile/src/routes/overview/OverviewDailyRegenerationAction.test.tsx` |
| `sheet PersonalSourceSheet › button › #conversation-personal-source-close` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedFileSource.test.tsx` |
| `sheet PersonalSourceSheet › button › 기록 출처 {number} 열기` | `apps/mobile/src/ragConversation/__tests__/ConversationDailyReportDocumentSources.test.tsx` |
| `sheet PersonalSourceSheet › button › 다시 시도` | `apps/mobile/src/generatedReports/__tests__/failedPossibilityPhotoReads.sqlite.test.tsx` |
| `sheet PersonalSourceSheet › button › 출처 열기, {label}` | `apps/mobile/src/ragConversation/__tests__/ConversationDailyReportDocumentSources.test.tsx` |
| `sheet PersonalSourceSheet › button › 통계 출처 {number} 근거 원본 {count}건` | `apps/mobile/src/ragConversation/__tests__/ConversationDailyReportSources.test.tsx` |
| `sheet PersonalSourceSheet › tab › #ai-feature-source-section-*` | `apps/mobile/src/routes/overview/OverviewRecentChangesSources.sqlite.test.tsx` |
| `sheet PrivacyNoticeModal › button › 닫기` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `sheet PrivacyNoticeModal › link › #privacy-notice-link-*` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `sheet PublicToolSourceSheet › button › #public-tool-source-close` | `apps/mobile/src/layout/__tests__/ModalRailCapacity.test.tsx` |
| `sheet PublicToolSourceSheet › link › 웹 출처 열기 {title}` | `apps/mobile/src/ragConversation/__tests__/PublicToolSourceShortModal.test.tsx` |
| `sheet QuestionCopyPrompt › button › 삭제하고 저장` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `sheet QuestionCopyPrompt › button › 질문과 답변 {count}개 삭제` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `sheet QuestionCopyPrompt › button › 취소` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `sheet QuestionCopyPrompt › checkbox › #question-copy-option-*` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `sheet ScheduleEventSheet › button › #calendar-candidate-*` | `apps/mobile/src/calendar/__tests__/ScheduleTimelineDenialOrder.test.tsx` |
| `sheet ScheduleEventSheet › button › #schedule-event-sheet-close` | `apps/mobile/src/calendar/__tests__/ScheduleEventMeasuredRail.test.tsx` |
| `sheet ScheduleEventSheet › button › {hours}시간` | `apps/mobile/src/layout/__tests__/ModalTopActionLine.test.tsx` |
| `sheet SettingsDailyReminderTimePicker › button › 시간 저장` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderSection.test.tsx` |
| `sheet SettingsDailyReminderTimePicker › button › 시간을 저장하고 알림 켜기` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderSection.test.tsx` |
| `sheet SettingsDailyReminderTimePicker › button › 취소` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderSection.test.tsx` |
| `sheet SourceEvidenceSheet › button › 닫기` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCitationRender.sqlite.test.tsx` |
| `sheet VoiceConversationScreen › button › #voice-*` | `apps/mobile/__tests__/voiceCallProbe.test.tsx` |
| `sheet VoiceConversationScreen › button › 답변 중단하고 말하기` | `apps/mobile/src/voiceConversation/__tests__/VoiceConversationScreen.test.tsx` |
| `sheet VoiceConversationScreen › button › 말하기 완료` | `apps/mobile/__tests__/voiceCallProbe.test.tsx` |
| `sheet VoiceConversationScreen › button › 음성 대화 종료` | `apps/mobile/__tests__/LiveVoiceStatusSpeechProbe.test.tsx` |
| `sheet VoiceConversationScreen › button › 음소거` | `apps/mobile/__tests__/LiveVoiceStatusSpeechProbe.test.tsx` |
| `sheet VoiceConversationScreen › button › 음소거 해제` | `apps/mobile/src/voiceConversation/__tests__/LiveVoiceCallLayout.test.tsx` |
| `sheet VoiceConversationScreen › button › 저장` | `apps/mobile/src/voiceConversation/__tests__/LiveActionConfirmation.sqlite.test.tsx` |
| `sheet VoiceConversationScreen › button › 취소` | `apps/mobile/src/voiceConversation/__tests__/LiveActionConfirmation.sqlite.test.tsx` |
| `sheet VoiceConversationScreen › button › 확인` | `apps/mobile/src/voiceConversation/__tests__/LiveSpokenSaveRefusals.sqlite.test.tsx` |
| `source-detail › button › #ai-feature-select-provider` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceLeaveNavigation.test.tsx` |
| `source-detail › button › #conversation-open-possibilities` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceLeaveNavigation.test.tsx` |
| `source-detail › button › #daily-report-request` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceLeaveNavigation.test.tsx` |
| `source-detail › button › #next-visit-provider-select` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › button › AI 선택` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `source-detail › button › {number}번째 문단의 기록 출처 열기` | `apps/mobile/src/ragConversation/__tests__/ConversationSourceReturnScroll.test.tsx` |
| `source-detail › button › 검토 취소` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › button › 근거 1개 보기` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › button › 근거 열기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `source-detail › button › 다시 시도` | `apps/mobile/src/ragConversation/__tests__/ConversationSourceReturnScroll.test.tsx` |
| `source-detail › button › 대화 목록` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceLeaveNavigation.test.tsx` |
| `source-detail › button › 뒤로` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `source-detail › button › 변경 저장` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › button › 사진 첨부` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `source-detail › button › 새 질문 추천 받기` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › button › 원문 근거 열기 {label}` | `apps/mobile/src/ragConversation/__tests__/ConversationSourceReturnScroll.test.tsx` |
| `source-detail › button › 진료 질문 준비하기` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceLeaveNavigation.test.tsx` |
| `source-detail › button › 질문 {number} 세부 수정` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › button › 질문 편집` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › button › 첨부 항목 선택` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceLeaveNavigation.test.tsx` |
| `source-detail › checkbox › 일반 질문으로 표시` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › control › #rag-conversation-send` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceLeaveNavigation.test.tsx` |
| `source-detail › field › 기록에 관해 물어보세요` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceLeaveNavigation.test.tsx` |
| `source-detail › field › 질문 {number}` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `source-detail › tab › #ai-feature-source-section-*` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowSourceReturn.test.tsx` |
| `visit-questions › button › #ai-feature-select-provider` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `visit-questions › button › #conversation-open-possibilities` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `visit-questions › button › #daily-report-request` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `visit-questions › button › #next-visit-provider-select` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionsReviewRoute.test.tsx` |
| `visit-questions › button › AI 선택` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `visit-questions › button › AI 선택 또는 변경` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionsReviewRoute.test.tsx` |
| `visit-questions › button › 검토 취소` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionsGenerationLeaveNavigation.test.tsx` |
| `visit-questions › button › 근거 1개 보기` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionsReviewRoute.test.tsx` |
| `visit-questions › button › 근거 열기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `visit-questions › button › 대화 목록` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `visit-questions › button › 뒤로` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlow.test.tsx` |
| `visit-questions › button › 변경 저장` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionsGenerationLeaveNavigation.test.tsx` |
| `visit-questions › button › 사진 첨부` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `visit-questions › button › 새 질문 추천 받기` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `visit-questions › button › 생성 취소` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionsGenerationLeaveNavigation.test.tsx` |
| `visit-questions › button › 예약 다시 확인` | `apps/mobile/__tests__/OverviewGeneratorTarget.test.tsx` |
| `visit-questions › button › 저장 중…` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionsGenerationLeaveNavigation.test.tsx` |
| `visit-questions › button › 진료 질문 준비하기` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `visit-questions › button › 질문 {number} 세부 수정` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionsReviewRoute.test.tsx` |
| `visit-questions › button › 질문 만들기` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `visit-questions › button › 질문 편집` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionOverlayActions.test.tsx` |
| `visit-questions › checkbox › 일반 질문으로 표시` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionsReviewRoute.test.tsx` |
| `visit-questions › control › #rag-conversation-send` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `visit-questions › field › 기록에 관해 물어보세요` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureFlowEntry.test.tsx` |
| `visit-questions › field › 질문 {number}` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionsReviewRoute.test.tsx` |

## Texts

| Text key | Shown by |
| --- | --- |
| `aiActivity.cancel` | `apps/mobile/src/ragConversation/__tests__/ConversationPreflightComposer.test.tsx` |
| `aiActivity.cancelled` | none |
| `aiActivity.draft.heading` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStreaming.test.tsx` |
| `aiActivity.draft.incompleteHeading` | `apps/mobile/src/ragConversation/__tests__/ConversationHistoryActivity.test.tsx` |
| `aiActivity.draft.incompleteNote` | `apps/mobile/src/ragConversation/__tests__/ConversationHistoryActivity.test.tsx` |
| `aiActivity.draft.note` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStreaming.test.tsx` |
| `aiActivity.evidence.cancelled` | none |
| `aiActivity.evidence.completed` | none |
| `aiActivity.evidence.failed` | none |
| `aiActivity.evidence.started` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStreaming.test.tsx` |
| `aiActivity.phase.research` | none |
| `aiActivity.phase.response` | none |
| `aiActivity.phase.revised` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStreaming.test.tsx` |
| `aiActivity.preparing` | none |
| `aiFeatures.disclaimer` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.diseaseHypotheses.action` | none |
| `aiFeatures.diseaseHypotheses.description` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.diseaseHypotheses.title` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.externalEvidence.action` | none |
| `aiFeatures.externalEvidence.articleOpenError` | none |
| `aiFeatures.externalEvidence.description` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.externalEvidence.title` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.heading` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.healthContext.searchFilter` | none |
| `aiFeatures.healthContext.searchFilterRedacted` | none |
| `aiFeatures.open` | none |
| `aiFeatures.preparation.title` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.ragConversation.action` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.ragConversation.description` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.ragConversation.title` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.review.title` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.source.changed` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceDetailPresentation.test.tsx` |
| `aiFeatures.source.loading` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportSourceResolveOwner.test.tsx` |
| `aiFeatures.source.missing` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceDetailPresentation.test.tsx` |
| `aiFeatures.source.quarantinedResearch` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceQuarantine.test.tsx` |
| `aiFeatures.source.regenerateResearch` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceQuarantine.test.tsx` |
| `aiFeatures.source.title` | none |
| `aiFeatures.source.unavailable` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportSourceResolveOwner.test.tsx` |
| `aiFeatures.subtitle` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.visitQuestions.action` | none |
| `aiFeatures.visitQuestions.description` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.visitQuestions.title` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `aiFeatures.visitQuestions.unavailable` | `apps/mobile/src/aiFeatures/__tests__/FeatureEntryScreen.test.tsx` |
| `apiKeyCard.accountInfo` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeySelectionChoices.test.tsx` |
| `apiKeyCard.billing` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.billingProjectKeyIssuance` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyCard.billingProjectKeyUsage` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyCard.cancel` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountCardEditing.test.tsx` |
| `apiKeyCard.checking` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.connect` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.connected` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeySelectionChoices.test.tsx` |
| `apiKeyCard.disconnected` | `apps/mobile/src/calendarModelSettings/__tests__/calendarCatalogReturn.test.tsx` |
| `apiKeyCard.existingKeyGuide` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyCard.freeTier` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyCard.keyPage` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.keyPageHint` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.keyScopeGuide` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyCard.linkFailed` | `apps/mobile/src/layout/__tests__/ExternalLink.test.tsx` |
| `apiKeyCard.linkedAccountGuide` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyCard.manage` | `apps/mobile/src/providers/selection/__tests__/CatalogAccountAlignment.test.tsx` |
| `apiKeyCard.openAIKeyIssuance` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.openAIKeyUsage` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.paidRegion` | `apps/mobile/src/providers/apiKey/__tests__/apiKeySelectionConfirmation.test.tsx` |
| `apiKeyCard.placeholder` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.readFailed` | `apps/mobile/src/voiceSettings/__tests__/OpenAIApiKeyAccountCard.test.tsx` |
| `apiKeyCard.recipient` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyCard.reopen` | `apps/mobile/src/voiceSettings/__tests__/OpenAIApiKeyAccountCard.test.tsx` |
| `apiKeyCard.reportedCostGuide` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyCard.saving` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountCardEditing.test.tsx` |
| `apiKeyCard.unsupported` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyProvider.apiKey` | none |
| `apiKeyProvider.disconnect` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyProvider.editKey` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountInitialStatus.test.tsx` |
| `apiKeyProvider.error.cancelled` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyReportedCostRetention.test.tsx` |
| `apiKeyProvider.error.invalid-key` | `apps/mobile/src/providers/apiKey/__tests__/RegistryApiKeyAccountCard.test.tsx` |
| `apiKeyProvider.error.invalid-key-format` | `apps/mobile/src/voiceSettings/__tests__/OpenAIApiKeyAccountCard.test.tsx` |
| `apiKeyProvider.error.invalid-request` | none |
| `apiKeyProvider.error.malformed` | none |
| `apiKeyProvider.error.network` | `apps/mobile/src/providers/apiKey/__tests__/RegistryApiKeyAccountCard.test.tsx` |
| `apiKeyProvider.error.permission` | none |
| `apiKeyProvider.error.quota` | none |
| `apiKeyProvider.error.rate-limited` | none |
| `apiKeyProvider.error.unavailable` | none |
| `apiKeyProvider.error.workspace-required` | `apps/mobile/src/providers/apiKey/__tests__/RegistryApiKeyAccountCard.test.tsx` |
| `apiKeyProvider.feature.calendarClassification` | none |
| `apiKeyProvider.feature.imageInput` | none |
| `apiKeyProvider.feature.publicWebSearch` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyProvider.feature.streaming` | none |
| `apiKeyProvider.feature.voice` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyGuideLines.test.tsx` |
| `apiKeyProvider.noticeLabel` | `apps/mobile/src/providers/apiKey/__tests__/apiKeySelectionConfirmation.test.tsx` |
| `apiKeyProvider.saveFailed` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountCardEditing.test.tsx` |
| `apiKeyProvider.selectionFreeTier` | `apps/mobile/src/providers/apiKey/__tests__/apiKeySelectionConfirmation.test.tsx` |
| `apiKeyProvider.selectionFreeTierLine` | `apps/mobile/src/agent/execution/__tests__/SettingsVendorNotice.test.tsx` |
| `apiKeyProvider.selectionPrivacy` | `apps/mobile/src/providers/apiKey/__tests__/apiKeySelectionConfirmation.test.tsx` |
| `apiKeyProvider.usageCost` | `apps/mobile/src/providers/apiKey/__tests__/apiKeySelectionConfirmation.test.tsx` |
| `app.actions.appointments` | none |
| `app.actions.getStarted` | none |
| `app.actions.recording` | none |
| `app.startup.migratingDatabase` | `apps/mobile/src/appEntry/__tests__/StartupMigrationIndicator.test.tsx` |
| `app.welcome.message` | none |
| `app.welcome.started` | none |
| `app.welcome.title` | `apps/mobile/__tests__/AppEntryComposition.test.tsx` |
| `appEntry.startupUnavailable` | `apps/mobile/src/appEntry/__tests__/StartupOverviewCanonicalEntry.test.tsx` |
| `appointments.actions.add` | `apps/mobile/src/calendar/__tests__/CalendarScrollEdge.test.tsx` |
| `appointments.actions.cancel` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.actions.cancelForClinic` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.actions.close` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.actions.edit` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.actions.save` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.actions.saving` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.cancelConfirmation.keep` | none |
| `appointments.cancelConfirmation.message` | none |
| `appointments.cancelConfirmation.title` | none |
| `appointments.cancelError` | `apps/mobile/__tests__/appointmentsLocalization.test.tsx` |
| `appointments.cancelled` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenNextVisit.test.tsx` |
| `appointments.description` | `apps/mobile/src/calendar/__tests__/CalendarScrollEdge.test.tsx` |
| `appointments.detail.selectPrompt` | `apps/mobile/src/calendar/__tests__/CalendarScrollEdge.test.tsx` |
| `appointments.detail.title` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.empty` | `apps/mobile/src/calendar/__tests__/CalendarScrollEdge.test.tsx` |
| `appointments.errors.invalidTime` | none |
| `appointments.fallbackTitle` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenNextVisit.test.tsx` |
| `appointments.form.clinicLabel` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.form.dateLabel` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.form.editTitle` | `apps/mobile/src/appointments/__tests__/AppointmentsPageHeading.test.tsx` |
| `appointments.form.newTitle` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.form.noteLabel` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.form.timeLabel` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.form.timezoneHint` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.loadError` | `apps/mobile/src/aiFeatures/integration/__tests__/OverviewNextAppointmentParity.sqlite.test.tsx` |
| `appointments.loading` | `apps/mobile/src/calendar/__tests__/CalendarScrollEdge.test.tsx` |
| `appointments.localTime` | `apps/mobile/src/calendar/__tests__/CalendarLinkingRevalidation.test.tsx` |
| `appointments.nextVisit` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.openError` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentRouteAdaptiveLayout.test.tsx` |
| `appointments.opening` | `apps/mobile/src/calendar/__tests__/SchedulePinnedMaterial.test.tsx` |
| `appointments.preparation.changed` | `apps/mobile/src/routes/overview/OverviewSavedVisitPreviewState.sqlite.test.tsx` |
| `appointments.preparation.dayBefore` | `apps/mobile/src/appointmentReminders/__tests__/reminderControlsLayout.test.tsx` |
| `appointments.preparation.disableReminder` | `apps/mobile/__tests__/reminderOriginControl.test.tsx` |
| `appointments.preparation.hourBefore` | `apps/mobile/src/appointmentReminders/__tests__/reminderControlsLayout.test.tsx` |
| `appointments.preparation.lockScreenPrivacy` | `apps/mobile/src/appointmentReminders/__tests__/reminderControlsLayout.test.tsx` |
| `appointments.preparation.oneReminder` | `apps/mobile/src/appointmentReminders/__tests__/reminderControlsLayout.test.tsx` |
| `appointments.preparation.permissionDenied` | `apps/mobile/src/appointmentReminders/__tests__/reminderSelectionObservation.test.tsx` |
| `appointments.preparation.scheduled` | `apps/mobile/src/appointmentReminders/__tests__/reminderAppIntegration.test.tsx` |
| `appointments.preparation.unscheduled` | `apps/mobile/__tests__/reminderOriginControl.test.tsx` |
| `appointments.preparation.updateFailed` | `apps/mobile/__tests__/reminderOriginControl.test.tsx` |
| `appointments.reminder.title` | `apps/mobile/src/appointmentReminders/__tests__/reminderControlsLayout.test.tsx` |
| `appointments.retry` | `apps/mobile/src/routes/__tests__/RouteLoadError.test.tsx` |
| `appointments.saveError` | `apps/mobile/__tests__/appointmentsLocalization.test.tsx` |
| `appointments.saved` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenAdaptiveLayout.test.tsx` |
| `appointments.section.history` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.section.upcoming` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.status.cancelled` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenNextVisit.test.tsx` |
| `appointments.status.completed` | none |
| `appointments.status.past` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.status.rescheduled` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionRefresh.test.tsx` |
| `appointments.status.scheduled` | `apps/mobile/src/appointments/__tests__/AppointmentsScreenSelectionTimeBoundary.test.tsx` |
| `appointments.title` | `apps/mobile/src/calendar/__tests__/CalendarScrollEdge.test.tsx` |
| `appointments.updated` | `apps/mobile/src/appointments/__tests__/AppointmentsPageHeading.test.tsx` |
| `appointments.validation.clinicRequired` | `apps/mobile/src/appointments/__tests__/AppointmentsPageHeading.test.tsx` |
| `appointments.validation.dateTimeInvalid` | `apps/mobile/__tests__/appointmentsLocalization.test.tsx` |
| `assistantAppearance.cancel` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.cancelling` | `apps/mobile/src/assistantAppearance/__tests__/AssistantHeader.test.tsx` |
| `assistantAppearance.clear` | none |
| `assistantAppearance.clearError` | none |
| `assistantAppearance.continue` | `apps/mobile/src/onboarding/__tests__/OnboardingHingePaneRender.test.tsx` |
| `assistantAppearance.defaultName` | `apps/mobile/src/voiceConversation/__tests__/voiceTranscript.test.tsx` |
| `assistantAppearance.errorCode` | `apps/mobile/src/appEntry/__tests__/StartupSurfaceForegroundReturn.test.tsx` |
| `assistantAppearance.introduction` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.invalidCharacters` | none |
| `assistantAppearance.invalidLength` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceEditorPresentation.test.tsx` |
| `assistantAppearance.leaf` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.literature` | `apps/mobile/src/aiFeatures/integration/__tests__/OverviewPossibilityFirstSend.sqlite.test.tsx` |
| `assistantAppearance.loadError` | `apps/mobile/src/appEntry/__tests__/StartupSurfaceForegroundReturn.test.tsx` |
| `assistantAppearance.nameHelp` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.nameLabel` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.nameOptional` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.namePlaceholder` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.neutral` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.preparing` | `apps/mobile/src/ragConversation/__tests__/apiKeyModelStoredSave.sqlite.test.tsx` |
| `assistantAppearance.privacy` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.records` | `apps/mobile/src/assistantAppearance/__tests__/AssistantHeader.test.tsx` |
| `assistantAppearance.retry` | `apps/mobile/src/appEntry/__tests__/StartupOverviewCanonicalEntry.test.tsx` |
| `assistantAppearance.save` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.saveError` | `apps/mobile/src/assistantAppearance/__tests__/AppearanceGate.test.tsx` |
| `assistantAppearance.selected` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.star` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.start` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.streaming` | `apps/mobile/src/assistantAppearance/__tests__/FloatingAssistantSurface.test.tsx` |
| `assistantAppearance.sun` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `assistantAppearance.title` | `apps/mobile/src/assistantAppearance/__tests__/AssistantProfileClearedChrome.test.tsx` |
| `assistantAppearance.waiting` | `apps/mobile/src/assistantAppearance/__tests__/AssistantHeader.test.tsx` |
| `assistantAppearance.welcome` | `apps/mobile/src/layout/__tests__/SafeAreaLayout.test.tsx` |
| `backup.action.adoptAccount` | none |
| `backup.action.backupNow` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.action.enableAutoBackup` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.action.openSettings` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.action.retry` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.adoptAccount.body` | none |
| `backup.adoptAccount.cancel` | none |
| `backup.adoptAccount.confirm` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.adoptAccount.title` | none |
| `backup.appDeletionRisk` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.autoBackup` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.autoBackupHint` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.backingUp` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.badge.a11y` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteAdaptive.test.tsx` |
| `backup.badge.needsAttention` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteAdaptive.test.tsx` |
| `backup.cellular.body` | none |
| `backup.cellular.bodyNoSize` | none |
| `backup.cellular.cancel` | none |
| `backup.cellular.confirm` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.cellular.title` | none |
| `backup.deletedRetention` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.done.announce` | none |
| `backup.intro.body` | none |
| `backup.intro.bodyNoSize` | `apps/mobile/src/routes/__tests__/SettingsBackupMoveNotice.test.tsx` |
| `backup.intro.ok` | `apps/mobile/src/routes/__tests__/SettingsBackupMoveNotice.test.tsx` |
| `backup.intro.settings` | none |
| `backup.intro.title` | `apps/mobile/src/routes/__tests__/SettingsBackupMoveNotice.test.tsx` |
| `backup.intro.whereToTurnOff` | `apps/mobile/src/routes/__tests__/SettingsBackupMoveNotice.test.tsx` |
| `backup.lastSuccess` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.move.body` | `apps/mobile/src/routes/__tests__/SettingsBackupMoveNotice.test.tsx` |
| `backup.move.title` | `apps/mobile/src/routes/__tests__/SettingsBackupMoveNotice.test.tsx` |
| `backup.newDeviceRequirement` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.notice.deviceStorage` | none |
| `backup.notice.icloudSignedOut` | none |
| `backup.notice.keyUnavailable` | none |
| `backup.notice.quotaExceeded` | none |
| `backup.notice.staleChanges` | none |
| `backup.notice.staleTitle` | none |
| `backup.notice.stoppedTitle` | none |
| `backup.pageDescription` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.pageTitle` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.scope` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.accountChanged.body` | none |
| `backup.state.accountChanged.title` | none |
| `backup.state.accountChangedAuto.body` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.accountChangedAuto.title` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.autoOff.title` | none |
| `backup.state.checking.title` | `apps/mobile/src/routes/__tests__/HealthDataNativeRailRevision.test.tsx` |
| `backup.state.deviceStorage.body` | none |
| `backup.state.deviceStorage.bodyNoSize` | none |
| `backup.state.deviceStorage.title` | none |
| `backup.state.failed.body` | none |
| `backup.state.failed.bodyNoCode` | none |
| `backup.state.failed.title` | none |
| `backup.state.firstInProgress.body` | none |
| `backup.state.firstInProgress.bodyNoProgress` | none |
| `backup.state.firstInProgress.title` | none |
| `backup.state.icloudRestricted.body` | none |
| `backup.state.icloudRestricted.title` | none |
| `backup.state.icloudSignedOut.body` | none |
| `backup.state.icloudSignedOut.title` | none |
| `backup.state.keyUnavailable.body` | none |
| `backup.state.keyUnavailable.title` | none |
| `backup.state.locked.body` | none |
| `backup.state.locked.title` | none |
| `backup.state.lowData.title` | none |
| `backup.state.lowPower.title` | none |
| `backup.state.network.title` | none |
| `backup.state.never.body` | `apps/mobile/src/routes/__tests__/SettingsBackupMoveNotice.test.tsx` |
| `backup.state.never.title` | `apps/mobile/src/routes/__tests__/SettingsBackupMoveNotice.test.tsx` |
| `backup.state.pendingChanges.body` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteAdaptive.test.tsx` |
| `backup.state.pendingChanges.title` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteAdaptive.test.tsx` |
| `backup.state.preparing.title` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.quotaExceeded.body` | none |
| `backup.state.quotaExceeded.bodyNoSize` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.quotaExceeded.title` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.skippedLarge.body` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.skippedLarge.bodyNoLimit` | none |
| `backup.state.skippedLarge.title` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.staleChanges.title` | none |
| `backup.state.success.title` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.temporarilyUnavailable.body` | none |
| `backup.state.temporarilyUnavailable.title` | none |
| `backup.state.unavailableInBuild.body` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.unavailableInBuild.title` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.state.uploading.body` | none |
| `backup.state.uploading.title` | none |
| `backup.state.waitingNow.body` | none |
| `backup.state.waitingWifi.body` | none |
| `backup.state.waitingWifi.title` | none |
| `backup.state.zoneReset.body` | none |
| `backup.state.zoneReset.title` | none |
| `backup.statusLabel` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `backup.time.date` | none |
| `backup.time.today` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `backup.time.yesterday` | none |
| `calendar.accessDenied` | none |
| `calendar.accessRestricted` | none |
| `calendar.accessibleDay` | none |
| `calendar.additionalEvents` | `apps/mobile/src/calendar/__tests__/ScheduleMonthGestures.test.tsx` |
| `calendar.allDay` | `apps/mobile/src/calendar/__tests__/CalendarMonthView.test.tsx` |
| `calendar.cancelSelection` | `apps/mobile/src/calendar/__tests__/CalendarSelectionSummary.test.tsx` |
| `calendar.candidateHint` | `apps/mobile/src/calendar/__tests__/CalendarMonthViewReconciliation.test.tsx` |
| `calendar.chooseAnother` | none |
| `calendar.confirm` | `apps/mobile/src/calendar/__tests__/CalendarSelectionSummary.test.tsx` |
| `calendar.confirmError` | `apps/mobile/src/healthkit/unifiedImport/__tests__/EventKitImportSectionCurrentConfirmation.test.tsx` |
| `calendar.confirmPrompt` | `apps/mobile/src/calendar/__tests__/CalendarSelectionSummary.test.tsx` |
| `calendar.confirmed` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportScreen.test.tsx` |
| `calendar.connect` | none |
| `calendar.description` | none |
| `calendar.empty` | `apps/mobile/src/calendar/__tests__/CalendarMonthEventRow.test.tsx` |
| `calendar.emptyQueryNote` | `apps/mobile/src/calendar/__tests__/CalendarMonthEventRow.test.tsx` |
| `calendar.eventChanged` | `apps/mobile/src/calendar/__tests__/CalendarLinkingRevalidation.test.tsx` |
| `calendar.eventMissing` | `apps/mobile/src/calendar/__tests__/CalendarLinkingScreen.test.tsx` |
| `calendar.eventNoTitle` | none |
| `calendar.fullAccessRequired` | none |
| `calendar.loadError` | none |
| `calendar.loading` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `calendar.nextMonth` | `apps/mobile/src/calendar/__tests__/CalendarMonthBoundaryNavigation.test.tsx` |
| `calendar.nextVisit` | `apps/mobile/src/calendar/__tests__/CalendarSelectionSummary.test.tsx` |
| `calendar.outsideQueryRange` | `apps/mobile/src/calendar/__tests__/CalendarMonthView.test.tsx` |
| `calendar.permissionExplanation` | `apps/mobile/src/routes/__tests__/SettingsCalendarPermissionSection.test.tsx` |
| `calendar.previousMonth` | `apps/mobile/src/calendar/__tests__/CalendarMonthBoundaryNavigation.test.tsx` |
| `calendar.reconfirm` | `apps/mobile/src/calendar/__tests__/CalendarLinkingScreen.test.tsx` |
| `calendar.reconfirmPrompt` | `apps/mobile/src/calendar/__tests__/CalendarLinkingScreen.test.tsx` |
| `calendar.resultsMayBeIncomplete` | `apps/mobile/src/calendar/__tests__/CalendarMonthView.test.tsx` |
| `calendar.reviewChange` | `apps/mobile/src/calendar/__tests__/CalendarLinkingRevalidation.test.tsx` |
| `calendar.saving` | `apps/mobile/src/healthkit/unifiedImport/__tests__/EventKitImportSectionCurrentConfirmation.test.tsx` |
| `calendar.selectEvent` | `apps/mobile/src/calendar/__tests__/ScheduleTimelineDenialOrder.test.tsx` |
| `calendar.selectedEvent` | `apps/mobile/src/calendar/__tests__/CalendarAccessibleDates.test.tsx` |
| `calendar.title` | `apps/mobile/src/calendar/__tests__/ScheduleContinuousCalendar.test.tsx` |
| `calendar.today` | `apps/mobile/src/calendar/__tests__/SchedulePinnedMaterial.test.tsx` |
| `calendar.tryAgainAfterPermission` | none |
| `calendar.verifyError` | none |
| `candidateDisplay.conflict` | `apps/mobile/src/encounterReview/__tests__/inputObservation.test.tsx` |
| `candidateDisplay.medication` | `apps/mobile/src/encounterReview/__tests__/inputObservation.test.tsx` |
| `candidateDisplay.plan` | `apps/mobile/src/encounterReview/__tests__/EncounterCandidatePages.test.tsx` |
| `candidateDisplay.range` | `apps/mobile/src/encounterReview/__tests__/inputObservation.test.tsx` |
| `candidateDisplay.revision` | `apps/mobile/src/encounterReview/__tests__/inputObservation.test.tsx` |
| `candidateDisplay.unknownSpeaker` | `apps/mobile/src/encounterReview/__tests__/inputObservation.test.tsx` |
| `chart.bloodPressure.day` | `apps/mobile/src/routes/overview/OverviewBloodPressureCard.test.tsx` |
| `chart.bloodPressure.dayRange` | `apps/mobile/src/routes/overview/OverviewWidgetChartHold.test.tsx` |
| `chart.bloodPressure.missing` | `apps/mobile/src/routes/overview/OverviewBloodPressureCard.test.tsx` |
| `chart.coverage` | `apps/mobile/src/ui/charts/__tests__/ChartPlotDuration.test.tsx` |
| `chart.dashedLine` | `apps/mobile/src/healthkit/__tests__/bloodPressureMixedConcepts.test.tsx` |
| `chart.details` | `apps/mobile/src/ui/charts/__tests__/ChartPlotNoDetails.test.tsx` |
| `chart.hideDetails` | `apps/mobile/src/healthkit/__tests__/HealthRecordsHeartRateRange.test.tsx` |
| `chart.measurementGap` | none |
| `chart.measurementPosition` | `apps/mobile/src/ui/charts/__tests__/ChartPlotSelection.test.tsx` |
| `chart.missing` | `apps/mobile/src/ui/charts/__tests__/HeartRateRangeChart.test.tsx` |
| `chart.next` | `apps/mobile/src/ui/charts/__tests__/ChartPlot.test.tsx` |
| `chart.nextPoint` | `apps/mobile/src/ui/charts/__tests__/ChartTooltipViewport.test.tsx` |
| `chart.page` | none |
| `chart.pageRange` | `apps/mobile/src/ui/charts/__tests__/ChartPlot.test.tsx` |
| `chart.pointSelectionHint` | `apps/mobile/src/ui/charts/__tests__/ChartTooltipViewport.test.tsx` |
| `chart.previous` | `apps/mobile/src/ui/charts/__tests__/ChartPlot.test.tsx` |
| `chart.previousPoint` | `apps/mobile/src/ui/charts/__tests__/ChartTooltipViewport.test.tsx` |
| `chart.rangeAndMean` | `apps/mobile/src/ui/charts/__tests__/ChartTooltipViewport.test.tsx` |
| `chart.selectedMeasurement` | `apps/mobile/src/ui/charts/__tests__/ChartPlotDuration.test.tsx` |
| `chart.singleSample` | `apps/mobile/src/ui/charts/__tests__/HeartRateRangeChart.test.tsx` |
| `chart.solidLine` | `apps/mobile/src/healthkit/__tests__/bloodPressureMixedConcepts.test.tsx` |
| `chart.source` | `apps/mobile/src/ui/charts/__tests__/ChartPlotDuration.test.tsx` |
| `chart.state.empty` | `apps/mobile/src/healthkit/__tests__/HealthRecordsChartFirst.test.tsx` |
| `chart.state.error` | `apps/mobile/src/healthkit/__tests__/HealthRecordsProtectedContinuity.test.tsx` |
| `chart.state.loading` | `apps/mobile/src/healthkit/__tests__/HealthRecordsProtectedContinuity.test.tsx` |
| `chart.state.permission` | `apps/mobile/src/ui/charts/__tests__/ChartBarTooltip.test.tsx` |
| `chart.state.ready` | `apps/mobile/src/ui/charts/__tests__/ChartPlotDuration.test.tsx` |
| `chart.state.stale` | `apps/mobile/src/ui/charts/__tests__/ChartPlot.test.tsx` |
| `computedTopic.catalogNamesInEvidence` | none |
| `computedTopic.confirmedMedication` | none |
| `computedTopic.doseDays` | none |
| `computedTopic.instruction` | none |
| `computedTopic.noDoseRecords` | none |
| `computedTopic.otherDoses` | none |
| `computedTopic.partialDaySuffix` | none |
| `computedTopic.prescription` | none |
| `computedTopic.registeredMedication` | none |
| `computedTopic.skipped` | none |
| `computedTopic.sourcePeriod` | none |
| `computedTopic.taken` | none |
| `computedTopic.title.medications` | none |
| `conversationActions.possibilities` | `apps/mobile/src/ragConversation/__tests__/ConversationPossibilityCorrectionMounted.sqlite.test.tsx` |
| `conversationDelivery.read` | `apps/mobile/src/ragConversation/__tests__/ConversationMessageReceipt.test.tsx` |
| `conversationDelivery.readMeaning` | `apps/mobile/src/ragConversation/__tests__/ConversationMessageReceipt.test.tsx` |
| `conversationDelivery.sending` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIChecklistPlan.integration.test.tsx` |
| `conversationDelivery.sent` | `apps/mobile/src/ragConversation/__tests__/ConversationMessageReceipt.test.tsx` |
| `conversationDelivery.submitted` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UICollectionOrdinal.test.tsx` |
| `conversationDelivery.waiting` | none |
| `conversationIntent.medicalLiterature` | none |
| `conversationIntent.possibilities` | `apps/mobile/src/ragConversation/__tests__/ConversationChoiceConsistency.test.tsx` |
| `conversationIntent.useSuggestion` | none |
| `conversationIntent.visitQuestions` | `apps/mobile/src/ragConversation/__tests__/ConversationVisitPreparationEntry.test.tsx` |
| `conversationInterruption.background-paused` | `apps/mobile/src/aiFeatures/integration/__tests__/viewsWithoutContinuation.sqlite.test.tsx` |
| `conversationInterruption.bridge-unavailable` | none |
| `conversationInterruption.cancelRestart` | `apps/mobile/__tests__/dailyReportRestartProbe.test.tsx` |
| `conversationInterruption.checkAction` | `apps/mobile/src/ragConversation/__tests__/ConversationInterruptionRecovery.test.tsx` |
| `conversationInterruption.checkFailed` | `apps/mobile/src/ragConversation/__tests__/ConversationInterruptionRecovery.test.tsx` |
| `conversationInterruption.checkNotice` | none |
| `conversationInterruption.checking` | `apps/mobile/src/ragConversation/__tests__/ConversationInterruptionRecovery.test.tsx` |
| `conversationInterruption.decision-required` | `apps/mobile/src/ragConversation/__tests__/ConversationEarlierContinue.sqlite.test.tsx` |
| `conversationInterruption.expired` | `apps/mobile/src/ragConversation/__tests__/ConversationShownAnswerInterruption.sqlite.test.tsx` |
| `conversationInterruption.lease-check-failed` | `apps/mobile/src/ragConversation/__tests__/ConversationVisitShortcutRetry.sqlite.test.tsx` |
| `conversationInterruption.lease-denied` | `apps/mobile/src/memory/__tests__/approvedSummarySectionSaveMoments.sqlite.test.tsx` |
| `conversationInterruption.pausedNotice` | `apps/mobile/src/ragConversation/__tests__/ConversationInterruptionRecovery.test.tsx` |
| `conversationInterruption.process-interrupted` | none |
| `conversationInterruption.protected-data` | `apps/mobile/src/ragConversation/__tests__/ConversationShownAnswerInterruption.sqlite.test.tsx` |
| `conversationInterruption.provider-failed` | none |
| `conversationInterruption.reattach` | `apps/mobile/src/ragConversation/__tests__/ConversationRestartAction.test.tsx` |
| `conversationInterruption.restartAction` | `apps/mobile/src/ragConversation/__tests__/ConversationRestartLifetime.test.tsx` |
| `conversationInterruption.restartTitle` | none |
| `conversationInterruption.restartWarning` | none |
| `conversationInterruption.resumeAction` | `apps/mobile/src/ragConversation/__tests__/EmptyAssistantBubble.test.tsx` |
| `conversationInterruption.resumeUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationInterruptionRecovery.test.tsx` |
| `conversationInterruption.user-stopped` | `apps/mobile/src/ragConversation/__tests__/ConversationArchivedPartialRestore.sqlite.test.tsx` |
| `conversationPreviousOutputs.notice` | `apps/mobile/src/ragConversation/__tests__/ConversationPreviousOutputs.test.tsx` |
| `conversationSteering.failed` | `apps/mobile/src/ragConversation/__tests__/ConversationSteeringControls.test.tsx` |
| `conversationSteering.not_applied` | `apps/mobile/src/ragConversation/__tests__/ConversationSteeringControls.test.tsx` |
| `conversationSteering.read` | `apps/mobile/src/ragConversation/__tests__/ConversationSteeringOpening.test.tsx` |
| `conversationSteering.readHint` | `apps/mobile/src/ragConversation/__tests__/ConversationSteeringOpening.test.tsx` |
| `conversationSteering.send` | none |
| `conversationSteering.sent` | `apps/mobile/src/ragConversation/__tests__/ConversationSteeringReceiptBoundary.sqlite.test.tsx` |
| `conversationTemplate.daily.scope` | none |
| `conversationTemplate.evidenceBalance` | none |
| `conversationTemplate.evidenceContrary` | none |
| `conversationTemplate.evidenceCount` | none |
| `conversationTemplate.evidenceSupporting` | none |
| `conversationTemplate.possibilities.comparisonLimits` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `conversationTemplate.possibilities.evidence` | `apps/mobile/src/ragConversation/__tests__/structuredPossibilityReport.test.tsx` |
| `conversationTemplate.possibilities.explanations` | `apps/mobile/src/ragConversation/__tests__/structuredPossibilityReport.test.tsx` |
| `conversationTemplate.possibilities.literature` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `conversationTemplate.possibilities.nextSteps` | `apps/mobile/src/ragConversation/__tests__/structuredPossibilityReport.test.tsx` |
| `conversationTemplate.possibilities.observations` | `apps/mobile/src/ragConversation/__tests__/structuredPossibilityReport.test.tsx` |
| `conversationTemplate.possibilities.records` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `conversationTemplate.possibilities.title` | `apps/mobile/src/routes/overview/StartupReportLiveAdoption.test.tsx` |
| `conversationTemplate.possibilities.unknowns` | `apps/mobile/src/ragConversation/__tests__/structuredPossibilityReport.test.tsx` |
| `conversationTemplate.possibilities.verifiedSources` | none |
| `dailyGuidance.conflictingPressure` | none |
| `dailyGuidance.elevatedPressure` | none |
| `dailyGuidance.severePressure` | none |
| `dailyReminder.openError` | none |
| `dailyReminder.openTitle` | none |
| `dailyReport.activity.emptySleep` | none |
| `dailyReport.activity.emptyWorkout` | none |
| `dailyReport.activity.recordedWorkout` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportWorkoutSleepEvidence.sqlite.test.tsx` |
| `dailyReport.analysis.actions` | none |
| `dailyReport.analysis.activeSymptoms` | none |
| `dailyReport.analysis.generated` | none |
| `dailyReport.analysis.history` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportAnalysis.test.tsx` |
| `dailyReport.analysis.limits` | `apps/mobile/src/ragConversation/__tests__/ConversationReportTemplates.test.tsx` |
| `dailyReport.analysis.measuredStepInterval` | none |
| `dailyReport.analysis.model` | none |
| `dailyReport.analysis.modelCaution` | none |
| `dailyReport.analysis.ongoingCoverage` | none |
| `dailyReport.analysis.patterns` | none |
| `dailyReport.analysis.plans` | none |
| `dailyReport.analysis.point` | `apps/mobile/src/routes/overview/OverviewDailyReportPending.sqlite.test.tsx` |
| `dailyReport.analysis.priorActiveSymptoms` | none |
| `dailyReport.analysis.priority` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportAnalysis.test.tsx` |
| `dailyReport.analysis.range` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailyReport.analysis.routineTakeaway` | none |
| `dailyReport.analysis.sampling` | none |
| `dailyReport.analysis.scope` | none |
| `dailyReport.assessment.bloodPressure` | none |
| `dailyReport.assessment.gap` | none |
| `dailyReport.assessment.insufficient` | none |
| `dailyReport.assessment.limitGap` | none |
| `dailyReport.assessment.limitUncompared` | none |
| `dailyReport.assessment.noComparableMeasurement` | none |
| `dailyReport.assessment.similarBrief` | none |
| `dailyReport.assessment.sleep` | none |
| `dailyReport.assessment.sleepConflictMeaning` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSplitJudgementRoundTrip.sqlite.test.tsx` |
| `dailyReport.assessment.sleepMeaning` | none |
| `dailyReport.assessment.uncompared` | none |
| `dailyReport.assessment.uncomparedMeaning` | none |
| `dailyReport.assessment.usual` | none |
| `dailyReport.back` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportPreviewStates.test.tsx` |
| `dailyReport.backAccessibility` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportPreviewStates.test.tsx` |
| `dailyReport.baseline.comparison` | none |
| `dailyReport.baseline.equal` | none |
| `dailyReport.baseline.focusComparison` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailyReport.baseline.higher` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailyReport.baseline.limit` | none |
| `dailyReport.baseline.lower` | none |
| `dailyReport.baseline.modelComparison` | none |
| `dailyReport.baseline.perMinute` | none |
| `dailyReport.baseline.title` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportEntryPrivacyIntegration.test.tsx` |
| `dailyReport.baseline.withinObservedRange` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportOwnerFeedbackRoundTrip.sqlite.test.tsx` |
| `dailyReport.cancel` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportQuickStart.test.tsx` |
| `dailyReport.cancelled` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportConversationFlowSelection.test.tsx` |
| `dailyReport.chat` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusedSummary.test.tsx` |
| `dailyReport.chatNote` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusedSummary.test.tsx` |
| `dailyReport.consent` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportConversationFlowSelection.test.tsx` |
| `dailyReport.context.appointment.cancelled` | none |
| `dailyReport.context.appointment.completed` | none |
| `dailyReport.context.appointment.rescheduled` | none |
| `dailyReport.context.appointment.scheduled` | none |
| `dailyReport.context.appointmentCoverage` | none |
| `dailyReport.context.appointmentFact` | none |
| `dailyReport.context.appointmentSource` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportEntryPrivacyIntegration.test.tsx` |
| `dailyReport.context.coverage` | none |
| `dailyReport.context.doseMissed` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusedSummary.test.tsx` |
| `dailyReport.context.doseMissedFocus` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailyReport.context.doseTaken` | none |
| `dailyReport.context.doseUnknown` | none |
| `dailyReport.context.doseUnknownFocus` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailyReport.context.symptomFollowUp` | none |
| `dailyReport.context.visitCompleted` | none |
| `dailyReport.context.visitMedication` | none |
| `dailyReport.context.visitOnly` | none |
| `dailyReport.context.visitSymptoms` | none |
| `dailyReport.coverage` | none |
| `dailyReport.coverage.attention` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportDetailPresentation.test.tsx` |
| `dailyReport.coverage.count` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `dailyReport.coverage.countUnknown` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.coverage.details.hide` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentCoverage.test.tsx` |
| `dailyReport.coverage.details.show` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentCoverage.test.tsx` |
| `dailyReport.coverage.freshnessUnknown` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `dailyReport.coverage.lastAttempt` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.coverage.lastSuccessful` | none |
| `dailyReport.coverage.none` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportPreviewStates.test.tsx` |
| `dailyReport.coverage.recordedScope` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportEntryPrivacyIntegration.test.tsx` |
| `dailyReport.coverage.stateUnknown` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.coverage.syncComplete` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.coverage.syncNotRequested` | none |
| `dailyReport.coverage.syncRetryable` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.date` | none |
| `dailyReport.deleted` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSourceInvalidation.test.tsx` |
| `dailyReport.deletedSource` | none |
| `dailyReport.document` | none |
| `dailyReport.document.untitled` | none |
| `dailyReport.documentExcerpt` | none |
| `dailyReport.documentSourceOpen` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentSourceLinks.test.tsx` |
| `dailyReport.documentSourceOrdinal` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentSourceLinks.test.tsx` |
| `dailyReport.dose` | none |
| `dailyReport.doseAmount` | none |
| `dailyReport.doseStatus` | none |
| `dailyReport.empty` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportPreviewStates.test.tsx` |
| `dailyReport.entryError` | none |
| `dailyReport.fact` | none |
| `dailyReport.failure` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.failure.consent` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.failure.contextBudget` | none |
| `dailyReport.failure.dayChanged` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.failure.persistence` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.failure.persistencePrevious` | none |
| `dailyReport.failure.provider` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportQuickStart.test.tsx` |
| `dailyReport.failure.retryCurrent` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportPostDispatchRecheck.test.tsx` |
| `dailyReport.failure.sourceRead` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.failure.sourceUnavailable` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.failure.validation` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.focus.change` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailyReport.focus.follow_up` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusedSummary.test.tsx` |
| `dailyReport.focus.gap` | `apps/mobile/src/ragConversation/__tests__/ReportA2UIChatAndRecordIds.test.tsx` |
| `dailyReport.focus.legacyChange` | none |
| `dailyReport.focus.legacyFollowUp` | none |
| `dailyReport.focus.observation` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportWorkoutSleepEvidence.sqlite.test.tsx` |
| `dailyReport.focus.pastTakeaway` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusedSummary.test.tsx` |
| `dailyReport.focus.similar` | `apps/mobile/src/ragConversation/__tests__/ReportA2UIChatAndRecordIds.test.tsx` |
| `dailyReport.focus.takeaway` | `apps/mobile/src/routes/overview/OverviewDailyTombstoneColdLookup.sqlite.test.tsx` |
| `dailyReport.followUpIdentity` | `apps/mobile/src/storage/__tests__/conversationWithdrawnDailyDisplay.sqlite.test.tsx` |
| `dailyReport.generate` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportConversationFlowSelection.test.tsx` |
| `dailyReport.generatedAt` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusedSummary.test.tsx` |
| `dailyReport.history.activity` | none |
| `dailyReport.history.completed` | none |
| `dailyReport.history.doseLimit` | none |
| `dailyReport.history.limit` | none |
| `dailyReport.history.medication` | none |
| `dailyReport.history.missed` | none |
| `dailyReport.history.recordedMedicationChange` | none |
| `dailyReport.history.title` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportEntryPrivacyIntegration.test.tsx` |
| `dailyReport.history.unknown` | none |
| `dailyReport.history.unnamed` | none |
| `dailyReport.history.urgentFirst` | none |
| `dailyReport.interpretation.heartDuringWorkout` | none |
| `dailyReport.latest` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.limit.conflict` | none |
| `dailyReport.limit.documentExcerptsOmitted` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentCoverage.test.tsx` |
| `dailyReport.limit.documentInventoryUnavailable` | none |
| `dailyReport.limit.documentOutsideDayCountUnavailable` | none |
| `dailyReport.limit.documentTextUnavailable` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentCoverage.test.tsx` |
| `dailyReport.limit.documentsOutsideDay` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentCoverage.test.tsx` |
| `dailyReport.limit.examDateUnknown` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentCoverage.test.tsx` |
| `dailyReport.limit.medication` | none |
| `dailyReport.limit.other` | none |
| `dailyReport.limit.recordingTranscriptUnavailable` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `dailyReport.limit.sync` | none |
| `dailyReport.limit.transcriptSegmentUnreadable` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `dailyReport.limit.transcriptSegmentsOmitted` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `dailyReport.loading` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportQuickStart.test.tsx` |
| `dailyReport.lookupError` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedSavedReportCards.sqlite.test.tsx` |
| `dailyReport.meal.loggedNutrition` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportConversationLines.sqlite.test.tsx` |
| `dailyReport.meal.majorContribution` | none |
| `dailyReport.medication.identity` | none |
| `dailyReport.medication.namedAction` | none |
| `dailyReport.missingOld` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportConversationFlowSelection.test.tsx` |
| `dailyReport.missingOldShort` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationReminderReportTask.test.tsx` |
| `dailyReport.observations` | `apps/mobile/src/ragConversation/__tests__/ArchivedDailyAvailabilityMatrix.sqlite.test.tsx` |
| `dailyReport.openFromChat` | none |
| `dailyReport.otherBackingSources` | none |
| `dailyReport.overview.analyze` | `apps/mobile/src/routes/overview/OverviewDailyTombstoneColdLookup.sqlite.test.tsx` |
| `dailyReport.overview.analyzing` | `apps/mobile/src/routes/overview/OverviewDailyCardSize.test.tsx` |
| `dailyReport.overview.closeDetails` | `apps/mobile/src/routes/overview/OverviewDailyRegenerationAction.test.tsx` |
| `dailyReport.overview.connect` | `apps/mobile/src/routes/overview/OverviewDailyRecordStates.sqlite.test.tsx` |
| `dailyReport.overview.detailSources` | `apps/mobile/src/routes/overview/SharedReportReadingLayout.test.tsx` |
| `dailyReport.overview.detailSubtitle` | `apps/mobile/src/routes/overview/OverviewDailyRegisteredTitle.sqlite.test.tsx` |
| `dailyReport.overview.details` | `apps/mobile/src/routes/overview/OverviewDailyReportPending.sqlite.test.tsx` |
| `dailyReport.overview.generationFailed` | `apps/mobile/src/routes/overview/OverviewDailyCardSize.test.tsx` |
| `dailyReport.overview.noRecords` | `apps/mobile/src/routes/overview/OverviewDailyRecordStates.sqlite.test.tsx` |
| `dailyReport.overview.noRecordsToday` | `apps/mobile/src/routes/overview/OverviewDailyDayChange.sqlite.test.tsx` |
| `dailyReport.overview.regenerate` | `apps/mobile/src/routes/overview/OverviewDailyRegenerationAction.test.tsx` |
| `dailyReport.overview.runningBody` | `apps/mobile/src/routes/overview/OverviewDailyCardSize.test.tsx` |
| `dailyReport.preparing` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportConversationFlowSelection.test.tsx` |
| `dailyReport.preview` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportPreviewStates.test.tsx` |
| `dailyReport.recovery.cancel` | `apps/mobile/__tests__/dailyRecoveryConsumerAcceptance.test.tsx` |
| `dailyReport.recovery.cutoff` | `apps/mobile/__tests__/dailyRecoveryConsumerAcceptance.test.tsx` |
| `dailyReport.recovery.loading` | `apps/mobile/__tests__/dailyRecoveryConsumerAcceptance.test.tsx` |
| `dailyReport.recovery.pending` | `apps/mobile/__tests__/dailyRecoveryConsumerAcceptance.test.tsx` |
| `dailyReport.recovery.resume` | `apps/mobile/__tests__/dailyRecoveryConsumerAcceptance.test.tsx` |
| `dailyReport.recovery.retryable` | none |
| `dailyReport.recovery.unavailable` | none |
| `dailyReport.regenerate` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTaskResult.test.tsx` |
| `dailyReport.reminderZone` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFlowSelection.test.tsx` |
| `dailyReport.reportCaution` | none |
| `dailyReport.reportCutoff` | `apps/mobile/src/ragConversation/__tests__/ArchivedDailyAvailabilityMatrix.sqlite.test.tsx` |
| `dailyReport.retry` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `dailyReport.savedRevision` | `apps/mobile/src/storage/__tests__/conversationWithdrawnDailyDisplay.sqlite.test.tsx` |
| `dailyReport.selectToday` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportConversationFlowSelection.test.tsx` |
| `dailyReport.selectionError` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportSelectionPersistence.test.tsx` |
| `dailyReport.severity` | none |
| `dailyReport.sleep.conflict` | none |
| `dailyReport.sleep.conflictDeviceModel` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSplitJudgementRoundTrip.sqlite.test.tsx` |
| `dailyReport.sleep.conflictSource` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSplitJudgementRoundTrip.sqlite.test.tsx` |
| `dailyReport.sleep.context` | none |
| `dailyReport.sleep.duration` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportWorkoutSleepEvidence.sqlite.test.tsx` |
| `dailyReport.sleep.limitedSources` | none |
| `dailyReport.sleep.noAsleep` | none |
| `dailyReport.sleep.shortInterval` | none |
| `dailyReport.sleep.unknown` | none |
| `dailyReport.source.calendar` | `apps/mobile/src/routes/overview/OverviewDailyReportSources.test.tsx` |
| `dailyReport.source.conflict` | none |
| `dailyReport.source.document` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentCoverage.test.tsx` |
| `dailyReport.source.dose` | `apps/mobile/src/routes/overview/OverviewDailyReportSources.test.tsx` |
| `dailyReport.source.health` | `apps/mobile/src/routes/overview/SharedReportReadingLayout.test.tsx` |
| `dailyReport.source.other` | none |
| `dailyReport.source.selection` | none |
| `dailyReport.source.symptom` | `apps/mobile/src/routes/overview/OverviewDailyReportSources.test.tsx` |
| `dailyReport.source.transcript` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `dailyReport.sourceError` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedSavedReportCards.sqlite.test.tsx` |
| `dailyReport.sourceLink` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSourceLinks.test.tsx` |
| `dailyReport.sourceTime` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.sources` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSourceLinks.test.tsx` |
| `dailyReport.stale` | `apps/mobile/src/ragConversation/__tests__/DailyReportDayCopyDiagnostic.sqlite.test.tsx` |
| `dailyReport.staleShort` | `apps/mobile/src/routes/overview/OverviewDailyUnavailableCreate.sqlite.test.tsx` |
| `dailyReport.statisticCitation` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportGroupedSourceLinks.test.tsx` |
| `dailyReport.status.available` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDocumentCoverage.test.tsx` |
| `dailyReport.status.empty` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.status.failed` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.status.notIncluded` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `dailyReport.status.stale` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.status.unknown` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportCoverage.test.tsx` |
| `dailyReport.suggestedQuestions` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSavedSection.test.tsx` |
| `dailyReport.supportedContext` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportAnalysis.test.tsx` |
| `dailyReport.symptom` | none |
| `dailyReport.systemCalendar.activity` | none |
| `dailyReport.systemCalendar.medical` | none |
| `dailyReport.systemCalendar.notIncluded` | none |
| `dailyReport.systemCalendar.readUnavailable` | none |
| `dailyReport.systemCalendar.scopedOut` | none |
| `dailyReport.systemCalendar.sourceLimit` | `apps/mobile/src/aiFeatures/integration/__tests__/failedDailyReportSources.sqlite.test.tsx` |
| `dailyReport.systemCalendar.sourceTitle` | `apps/mobile/src/aiFeatures/integration/__tests__/failedDailyReportSources.sqlite.test.tsx` |
| `dailyReport.systemCalendar.unavailable` | none |
| `dailyReport.title` | `apps/mobile/src/ragConversation/__tests__/ConversationTerminalReceipt.test.tsx` |
| `dailyReport.tomorrow.buildHistory` | none |
| `dailyReport.tomorrow.doseRecord` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusedSummary.test.tsx` |
| `dailyReport.tomorrow.higher` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailyReport.tomorrow.keepTracking` | none |
| `dailyReport.tomorrow.lower` | none |
| `dailyReport.tomorrow.noteContext` | none |
| `dailyReport.tomorrow.oneSource` | none |
| `dailyReport.tomorrow.recheck` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailyReport.tomorrow.sleepConflict` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSplitJudgementRoundTrip.sqlite.test.tsx` |
| `dailyReport.tomorrow.sleepGaps` | none |
| `dailyReport.transcript` | none |
| `dailyReport.transcript.source` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `dailyReport.useLatestSaved` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTaskRecovery.test.tsx` |
| `dailySynthesis.changed` | none |
| `dailySynthesis.collapse` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportSavedSection.test.tsx` |
| `dailySynthesis.conflicting` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDayGuidanceRoundTrip.sqlite.test.tsx` |
| `dailySynthesis.currentUnknown` | none |
| `dailySynthesis.decreased` | none |
| `dailySynthesis.expand` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationReminderReportTask.test.tsx` |
| `dailySynthesis.increased` | none |
| `dailySynthesis.insufficient` | none |
| `dailySynthesis.interval` | none |
| `dailySynthesis.notClinical` | none |
| `dailySynthesis.perMinute` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `dailySynthesis.resolved` | none |
| `dailySynthesis.same` | none |
| `dailySynthesis.single` | none |
| `dailySynthesis.steps` | none |
| `dateSelection.cancel` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.chooseMonthYear` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.collapsed` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.confirm` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.done` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.expanded` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.invalidMessage` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.invalidTitle` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.monthColumn` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.nextMonth` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.preserveOriginal` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.previousMonth` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.referenceDate` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.today` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `dateSelection.yearColumn` | `apps/mobile/src/dateSelection/__tests__/DateSelectionMountedRailPolicy.test.tsx` |
| `deleteAllData.action` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.backup` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.backupNote` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.cancel` | none |
| `deleteAllData.confirmMessage` | none |
| `deleteAllData.confirmTitle` | none |
| `deleteAllData.deleted` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.deletedTitle` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.failed` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.importNote` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.kept` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.keptTitle` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.pending` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.recording` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.removed` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.running` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.title` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `deleteAllData.voice` | `apps/mobile/src/routes/__tests__/SettingsDeleteDataRoute.test.tsx` |
| `diet.addPhoto` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.addPhotoHint` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.addPhotoLabel` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.alreadyRegistered` | `apps/mobile/src/diet/__tests__/MealReviewRoute.test.tsx` |
| `diet.analysis.analyzingOnDevice` | none |
| `diet.analysis.completedLabel` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisProgress.test.tsx` |
| `diet.analysis.counter` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisCompletionRecovery.sqlite.test.tsx` |
| `diet.analysis.photosAnalyzingOnDevice` | `apps/mobile/src/diet/__tests__/mealPhotoAppleRoutes.sqlite.test.tsx` |
| `diet.analysis.photosReachedOnDevice` | `apps/mobile/src/diet/__tests__/mealMenuLateAnswers.sqlite.test.tsx` |
| `diet.analysis.progressLabel` | `apps/mobile/src/diet/__tests__/mealMenuLateAnswers.sqlite.test.tsx` |
| `diet.analysis.recipient` | none |
| `diet.analysis.recipientLabel` | none |
| `diet.analysis.recipientLabelOnDevice` | none |
| `diet.analysis.returnToDiet` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisCompletionRecovery.sqlite.test.tsx` |
| `diet.analysis.sending` | none |
| `diet.analysis.skip` | `apps/mobile/src/diet/__tests__/mealMenuLateAnswers.sqlite.test.tsx` |
| `diet.analysis.title` | none |
| `diet.camera.denied` | none |
| `diet.camera.done` | none |
| `diet.camera.more` | none |
| `diet.camera.takenMessage` | none |
| `diet.camera.takenTitle` | none |
| `diet.cancel` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `diet.card.accessibility` | `apps/mobile/src/diet/__tests__/MealCarouselOwnership.test.tsx` |
| `diet.date.choose` | `apps/mobile/src/diet/__tests__/DietDateHeaderCentering.test.tsx` |
| `diet.date.next` | `apps/mobile/src/diet/__tests__/DietDateHeaderCentering.test.tsx` |
| `diet.date.previous` | `apps/mobile/src/diet/__tests__/DietDateHeaderCentering.test.tsx` |
| `diet.date.today` | `apps/mobile/src/diet/__tests__/DietDateHeaderCentering.test.tsx` |
| `diet.date.todayLabel` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.day.accessChanged` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `diet.day.all` | none |
| `diet.day.allRegistered` | none |
| `diet.day.allRegisteredToday` | none |
| `diet.day.announcement` | none |
| `diet.day.auth` | none |
| `diet.day.cancelActive` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `diet.day.cancelled` | `apps/mobile/src/diet/__tests__/dayClassificationInterruption.test.tsx` |
| `diet.day.candidate` | none |
| `diet.day.candidates` | none |
| `diet.day.chosenDate` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `diet.day.denied` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `diet.day.downloadFailed` | `apps/mobile/src/diet/__tests__/DayImportRetry.test.tsx` |
| `diet.day.empty` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `diet.day.emptyToday` | none |
| `diet.day.excludeAll` | none |
| `diet.day.excluded` | none |
| `diet.day.extend` | `apps/mobile/src/diet/__tests__/DayClassification.test.tsx` |
| `diet.day.food` | none |
| `diet.day.invalidResponse` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `diet.day.keepReady` | `apps/mobile/src/diet/__tests__/DayImportRetry.test.tsx` |
| `diet.day.limit` | none |
| `diet.day.limited` | none |
| `diet.day.manual` | none |
| `diet.day.missing` | none |
| `diet.day.model` | `apps/mobile/src/diet/__tests__/DayClassification.test.tsx` |
| `diet.day.noFood` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `diet.day.noFresh` | none |
| `diet.day.notSent` | none |
| `diet.day.offline` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `diet.day.openModel` | `apps/mobile/src/diet/__tests__/dayClassificationInterruption.test.tsx` |
| `diet.day.other` | none |
| `diet.day.partial` | none |
| `diet.day.photosUnusable` | `apps/mobile/src/routes/__tests__/RetainedDietAddInterruption.sqlite.test.tsx` |
| `diet.day.progressLabel` | none |
| `diet.day.quota` | none |
| `diet.day.refused` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `diet.day.rescan` | none |
| `diet.day.retryFailed` | `apps/mobile/src/diet/__tests__/DayImportRetry.test.tsx` |
| `diet.day.retryOne` | `apps/mobile/src/diet/__tests__/DayImportRetry.test.tsx` |
| `diet.day.reviewCandidates` | `apps/mobile/src/routes/__tests__/RetainedDietUnopenedReview.sqlite.test.tsx` |
| `diet.day.reviewNotOpened` | `apps/mobile/src/routes/__tests__/RetainedDietUnopenedReview.sqlite.test.tsx` |
| `diet.day.saveError` | none |
| `diet.day.saving` | `apps/mobile/src/routes/__tests__/RetainedDietUnopenedReview.sqlite.test.tsx` |
| `diet.day.scanError` | none |
| `diet.day.send` | none |
| `diet.day.startHint` | `apps/mobile/src/diet/__tests__/dayClassificationPause.test.tsx` |
| `diet.day.summary` | none |
| `diet.day.today` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.day.unavailable` | `apps/mobile/src/diet/__tests__/dayClassificationInterruption.test.tsx` |
| `diet.day.unselected` | none |
| `diet.day.unsupported` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `diet.day.unsure` | none |
| `diet.deleted` | `apps/mobile/src/diet/__tests__/DietHomeUndoFocus.test.tsx` |
| `diet.detail.addPhoto` | `apps/mobile/src/diet/__tests__/MealDetailPhotoOverlay.sqlite.test.tsx` |
| `diet.detail.delete` | `apps/mobile/src/navigation/__tests__/NavigationRegisteredHeaderLane.test.tsx` |
| `diet.detail.deleteAction` | `apps/mobile/src/diet/__tests__/MealDetailPhotoOverlay.sqlite.test.tsx` |
| `diet.detail.deleteConfirm` | none |
| `diet.detail.deleteConfirmMessage` | none |
| `diet.detail.deleteHint` | `apps/mobile/src/navigation/__tests__/NavigationRegisteredHeaderLane.test.tsx` |
| `diet.detail.menu` | none |
| `diet.detail.menuAdd` | none |
| `diet.detail.menuEditName` | `apps/mobile/src/diet/__tests__/MealMenuListRow.test.tsx` |
| `diet.detail.menuEmpty` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.detail.menuLimit` | `apps/mobile/src/diet/__tests__/mealFoodLinking.sqlite.test.tsx` |
| `diet.detail.menuMore` | none |
| `diet.detail.menuNameRequired` | `apps/mobile/src/diet/__tests__/MealDetailRoute.test.tsx` |
| `diet.detail.menuPlaceholder` | none |
| `diet.detail.menuRemove` | `apps/mobile/src/diet/__tests__/MealMenuListRow.test.tsx` |
| `diet.detail.menuRemoveAction` | none |
| `diet.detail.menuTooLong` | none |
| `diet.detail.missing` | `apps/mobile/src/diet/__tests__/MealDetailTitleFocus.test.tsx` |
| `diet.detail.party` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `diet.detail.partyConfirm` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `diet.detail.partyCustom` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.detail.photoCaptureTime` | none |
| `diet.detail.photoImportedTime` | none |
| `diet.detail.photoManage` | none |
| `diet.detail.photoMenuByAssistant` | `apps/mobile/src/diet/__tests__/MealDetailPhotoModelSwitch.test.tsx` |
| `diet.detail.photoMenuChangeModel` | `apps/mobile/src/diet/__tests__/MealDetailPhotoModelSwitch.test.tsx` |
| `diet.detail.photoMenuChecking` | `apps/mobile/src/diet/__tests__/MealDetailPhotoModelSwitch.test.tsx` |
| `diet.detail.photoMenuNeedsPhoto` | `apps/mobile/src/diet/__tests__/MealDetailPhotoMenuAction.test.tsx` |
| `diet.detail.photoMenuOptions` | none |
| `diet.detail.photoMenuPickModel` | `apps/mobile/src/diet/__tests__/MealDetailMenuAnalysis.test.tsx` |
| `diet.detail.photoMenuUnavailable` | `apps/mobile/src/diet/__tests__/MealDetailPhotoModelSwitch.test.tsx` |
| `diet.detail.photoMenuUnsupported` | `apps/mobile/src/diet/__tests__/MealDetailPhotoModelSwitch.test.tsx` |
| `diet.detail.photoTimeUnknown` | none |
| `diet.detail.photoView` | `apps/mobile/src/diet/__tests__/MealDetailPhotoPreviewAccessibility.test.tsx` |
| `diet.detail.registeredMenu` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.detail.removePhoto` | `apps/mobile/src/diet/__tests__/MealDetailPhotoOverlay.sqlite.test.tsx` |
| `diet.detail.removePhotoConfirm` | none |
| `diet.detail.slot` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `diet.detail.time` | none |
| `diet.detail.title` | `apps/mobile/src/diet/__tests__/MealDetailPhotoOverlay.sqlite.test.tsx` |
| `diet.detail.titleAccessibility` | `apps/mobile/src/diet/__tests__/MealDetailPhotoOverlay.sqlite.test.tsx` |
| `diet.empty.day` | `apps/mobile/src/diet/__tests__/DietHomeUndoFocus.test.tsx` |
| `diet.empty.first` | `apps/mobile/src/diet/__tests__/singlePhotoSaveRetryScreen.test.tsx` |
| `diet.error.locked` | none |
| `diet.error.saveFailed` | `apps/mobile/src/diet/__tests__/MealReviewSaveFailure.test.tsx` |
| `diet.error.storageFull` | `apps/mobile/src/diet/__tests__/mealDetailPhotoRetryScreen.test.tsx` |
| `diet.error.tooLarge` | `apps/mobile/src/diet/__tests__/MealReviewRoute.test.tsx` |
| `diet.error.unavailable` | none |
| `diet.error.unsupported` | none |
| `diet.export.activityFailed` | `apps/mobile/src/diet/__tests__/MealDetailNoticeSlot.test.tsx` |
| `diet.export.allMissing` | `apps/mobile/src/diet/__tests__/dietExportAnnouncement.test.tsx` |
| `diet.export.cancelHint` | `apps/mobile/src/diet/__tests__/DietDeletePlace.test.tsx` |
| `diet.export.continue` | none |
| `diet.export.deleteConfirm` | none |
| `diet.export.deleteConfirmFinal` | none |
| `diet.export.deleteSelected` | `apps/mobile/src/diet/__tests__/DietDeletePlace.test.tsx` |
| `diet.export.deleteSelectionChanged` | none |
| `diet.export.executeHint` | `apps/mobile/src/diet/__tests__/DietDeletePlace.test.tsx` |
| `diet.export.executeLabel` | `apps/mobile/src/diet/__tests__/DietDeletePlace.test.tsx` |
| `diet.export.firstNotice` | none |
| `diet.export.mealLabel` | `apps/mobile/src/navigation/__tests__/NavigationRegisteredHeaderLane.test.tsx` |
| `diet.export.mealLabelEmpty` | `apps/mobile/src/diet/__tests__/MealDetailPhotoOverlay.sqlite.test.tsx` |
| `diet.export.partlyMissing` | `apps/mobile/src/diet/__tests__/MealDetailNoticeSlot.test.tsx` |
| `diet.export.preparing` | `apps/mobile/src/diet/__tests__/dietExportAnnouncement.test.tsx` |
| `diet.export.selectHint` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.export.selectLabel` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.export.selectMeal` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.export.selected` | `apps/mobile/src/diet/__tests__/DietHomeHeaderActionTone.sqlite.test.tsx` |
| `diet.export.selectedAnnouncement` | none |
| `diet.export.selectionEnded` | none |
| `diet.export.selectionStarted` | none |
| `diet.export.shareUnavailable` | none |
| `diet.export.stampFailed` | `apps/mobile/src/diet/__tests__/MealDetailExport.test.tsx` |
| `diet.export.title` | `apps/mobile/src/navigation/__tests__/NavigationRegisteredHeaderLane.test.tsx` |
| `diet.export.unselectable` | `apps/mobile/src/diet/__tests__/DietExportReleaseGeometry.sqlite.test.tsx` |
| `diet.food.activeMethod` | none |
| `diet.food.addAsNamed` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.addSearch` | none |
| `diet.food.amountSection` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.amountToSave` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.amountUnitAccessibility` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.backToResults` | none |
| `diet.food.basis` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.food.customLimit` | none |
| `diet.food.customPeople` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.direct` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.directOptionalDetails` | none |
| `diet.food.eatAlone` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.eatenAmount` | none |
| `diet.food.editCustom` | `apps/mobile/src/diet/__tests__/mealPrefilledFoodFilter.sqlite.test.tsx` |
| `diet.food.editExactPortion` | none |
| `diet.food.editNutrition` | `apps/mobile/src/diet/__tests__/mealPartyOwnership.sqlite.test.tsx` |
| `diet.food.editPortionLabel` | none |
| `diet.food.empty` | `apps/mobile/src/diet/__tests__/DietFoodSearchKeyboardPlacement.test.tsx` |
| `diet.food.extraNutrients` | none |
| `diet.food.fewerNutrients` | none |
| `diet.food.filter.all` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.filter.custom` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.filter.dish` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.filter.processed` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.filter.raw` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.finishExactPortion` | none |
| `diet.food.invalid` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `diet.food.keepCustom` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `diet.food.keepPortions` | none |
| `diet.food.linkNutrition` | `apps/mobile/src/diet/__tests__/MealNutritionLinkModalOwnership.sqlite.test.tsx` |
| `diet.food.linkNutritionFor` | `apps/mobile/src/diet/__tests__/MealNutritionLinkModalOwnership.sqlite.test.tsx` |
| `diet.food.manualAlternative` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.measuredAmount` | none |
| `diet.food.methodMeasured` | none |
| `diet.food.methodPortion` | none |
| `diet.food.name` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.food.nutritionBasisHint` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.food.nutritionBasisPrecision` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `diet.food.optionalNutrition` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.food.peopleCount` | none |
| `diet.food.portion` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.portionCount` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.portionInvalid` | `apps/mobile/src/diet/__tests__/MealDetailCatalogPortionRail.sqlite.test.tsx` |
| `diet.food.portionRange` | none |
| `diet.food.query` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.recalculate` | none |
| `diet.food.recalculateConfirm` | none |
| `diet.food.recalculateUnavailable` | none |
| `diet.food.removeCustom` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.food.removeCustomMessage` | none |
| `diet.food.replaceCustom` | none |
| `diet.food.save` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.savedPortion` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.search` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.searchFailed` | `apps/mobile/src/diet/__tests__/mealFoodPortionEditing.sqlite.test.tsx` |
| `diet.food.searchResults` | none |
| `diet.food.searchStartHint` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.searching` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.servingDefault` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `diet.food.servingLabel` | none |
| `diet.food.servingWeight` | none |
| `diet.food.share` | none |
| `diet.food.shareGroup` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.sharePeople` | none |
| `diet.food.shareTotal` | none |
| `diet.food.source.ai_estimated` | none |
| `diet.food.source.official_db` | none |
| `diet.food.source.user_custom` | none |
| `diet.food.sourceMissing` | none |
| `diet.food.sources` | none |
| `diet.food.spokenEnergy` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.thisMealOnly` | `apps/mobile/src/diet/__tests__/mealFoodNewEntry.sqlite.test.tsx` |
| `diet.food.unitGrams` | `apps/mobile/src/diet/__tests__/mealFoodServingBasis.test.tsx` |
| `diet.food.unitMilliliters` | `apps/mobile/src/diet/__tests__/mealPartyOwnership.sqlite.test.tsx` |
| `diet.food.unitServings` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.food.verifyValues` | `apps/mobile/src/diet/__tests__/MealDetailNutritionRows.sqlite.test.tsx` |
| `diet.import.progress` | `apps/mobile/src/diet/__tests__/mealPhotoImportProgress.test.tsx` |
| `diet.loadFailed` | `apps/mobile/src/routes/__tests__/RetainedDietProtectionProof.sqlite.test.tsx` |
| `diet.loading` | `apps/mobile/src/diet/__tests__/MealDetailPhotoOverlay.sqlite.test.tsx` |
| `diet.menu.aiBadge` | none |
| `diet.menu.aiItem` | none |
| `diet.menu.more` | none |
| `diet.menuFind.action` | none |
| `diet.menuFind.consentMissing` | `apps/mobile/src/diet/__tests__/mealMenuFindWithoutConsent.test.tsx` |
| `diet.menuFind.openModelSettings` | `apps/mobile/src/routes/__tests__/SettingsDietMenuAutoAnalysisSection.test.tsx` |
| `diet.menuFind.unselected` | none |
| `diet.menuFind.unsupported` | none |
| `diet.menuResult.auth` | `apps/mobile/src/diet/__tests__/DietMenuPhotoProgress.test.tsx` |
| `diet.menuResult.found` | `apps/mobile/src/diet/__tests__/MealDetailMenuAnalysis.test.tsx` |
| `diet.menuResult.manualFound` | `apps/mobile/src/diet/__tests__/DietMenuPhotoProgress.test.tsx` |
| `diet.menuResult.manualNone` | none |
| `diet.menuResult.noReply` | `apps/mobile/src/diet/__tests__/DietMenuPhotoProgress.test.tsx` |
| `diet.menuResult.notFound` | `apps/mobile/src/diet/__tests__/MealDetailMenuAnalysis.test.tsx` |
| `diet.menuResult.offline` | none |
| `diet.menuResult.openSettings` | `apps/mobile/src/diet/__tests__/DietMenuPhotoProgress.test.tsx` |
| `diet.menuResult.quota` | none |
| `diet.menuResult.retry` | `apps/mobile/src/diet/__tests__/DietMenuPhotoProgress.test.tsx` |
| `diet.menuResult.usedPhotos` | `apps/mobile/src/diet/__tests__/DietMenuPhotoProgress.test.tsx` |
| `diet.menuSaved.allFound` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisCompletionRecovery.sqlite.test.tsx` |
| `diet.menuSaved.none` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisCompletionRecovery.sqlite.test.tsx` |
| `diet.menuSaved.partial` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisRoute.test.tsx` |
| `diet.notice.stampDeferredStorageFull` | `apps/mobile/src/diet/__tests__/mealStampNoticeTiming.test.tsx` |
| `diet.nutrition.carbohydrateG` | `apps/mobile/src/diet/__tests__/mealCardNutritionAccessibility.sqlite.test.tsx` |
| `diet.nutrition.cholesterolMg` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.nutrition.dayTotal` | `apps/mobile/src/diet/__tests__/nutritionValueContinuity.test.tsx` |
| `diet.nutrition.energyKcal` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.nutrition.estimated` | none |
| `diet.nutrition.fatG` | `apps/mobile/src/diet/__tests__/mealCardNutritionAccessibility.sqlite.test.tsx` |
| `diet.nutrition.fiberG` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.nutrition.mealTotal` | `apps/mobile/src/diet/__tests__/nutritionValueContinuity.test.tsx` |
| `diet.nutrition.missing` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.nutrition.portionPreview` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.nutrition.proteinG` | `apps/mobile/src/diet/__tests__/mealCardNutritionAccessibility.sqlite.test.tsx` |
| `diet.nutrition.reference` | none |
| `diet.nutrition.saturatedFatG` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.nutrition.sodiumMg` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.nutrition.sugarsG` | `apps/mobile/src/diet/__tests__/mealCardNutritionAccessibility.sqlite.test.tsx` |
| `diet.nutrition.transFatG` | `apps/mobile/src/diet/__tests__/DietEditorDirectTopActions.test.tsx` |
| `diet.openExisting` | `apps/mobile/src/diet/__tests__/MealReviewRoute.test.tsx` |
| `diet.openSettings` | `apps/mobile/src/diet/__tests__/DayClassificationInline.test.tsx` |
| `diet.overview.add` | `apps/mobile/src/routes/overview/OverviewDailyEligibilityRoute.sqlite.test.tsx` |
| `diet.overview.carbohydrate` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.overview.estimated` | `apps/mobile/src/diet/__tests__/nutritionValueContinuity.test.tsx` |
| `diet.overview.fat` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.overview.open` | `apps/mobile/src/routes/overview/OverviewDailyEligibilityRoute.sqlite.test.tsx` |
| `diet.overview.protein` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.overview.sugar` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `diet.overview.today` | `apps/mobile/src/routes/overview/OverviewDailyEligibilityRoute.sqlite.test.tsx` |
| `diet.party.accessibility` | `apps/mobile/src/diet/__tests__/dietSavedNutritionList.sqlite.test.tsx` |
| `diet.party.alone` | `apps/mobile/src/diet/__tests__/MealCardMenuPills.test.tsx` |
| `diet.party.count` | none |
| `diet.party.countOrMore` | none |
| `diet.party.decrease` | none |
| `diet.party.increase` | none |
| `diet.party.unset` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `diet.photoCount` | none |
| `diet.photoLabel` | `apps/mobile/src/diet/__tests__/MealCarouselOwnership.test.tsx` |
| `diet.photoMissing` | `apps/mobile/src/diet/__tests__/MealPhotoViewLoading.test.tsx` |
| `diet.photoNext` | `apps/mobile/src/diet/__tests__/MealCarouselOwnership.test.tsx` |
| `diet.photoPosition` | none |
| `diet.photoPrevious` | `apps/mobile/src/diet/__tests__/MealCarouselOwnership.test.tsx` |
| `diet.photoStampDisplayFailed` | `apps/mobile/src/diet/__tests__/MealPhotoDecodeAttempt.test.tsx` |
| `diet.photoStampLoading` | `apps/mobile/src/diet/__tests__/MealPhotoViewLoading.test.tsx` |
| `diet.photoStampedHint` | none |
| `diet.pickFromAlbum` | none |
| `diet.retry` | `apps/mobile/src/routes/__tests__/RetainedDietProtectionProof.sqlite.test.tsx` |
| `diet.retry.cameraDiscard` | none |
| `diet.review.failed` | none |
| `diet.review.failedPositions` | `apps/mobile/src/diet/__tests__/dietScreenRegressions.test.tsx` |
| `diet.review.merge` | `apps/mobile/src/diet/__tests__/MealReviewResponsiveGrid.test.tsx` |
| `diet.review.registered` | `apps/mobile/src/diet/__tests__/MealReviewRoute.test.tsx` |
| `diet.review.save` | `apps/mobile/src/diet/__tests__/MealReviewResponsiveGrid.test.tsx` |
| `diet.review.savedConfirm` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisRoute.test.tsx` |
| `diet.review.savedCountTitle` | `apps/mobile/src/diet/__tests__/DietMenuAnalysisCompletionRecovery.sqlite.test.tsx` |
| `diet.review.split` | `apps/mobile/src/diet/__tests__/MealReviewResponsiveGrid.test.tsx` |
| `diet.review.title` | `apps/mobile/src/diet/__tests__/MealReviewResponsiveGrid.test.tsx` |
| `diet.slot.breakfast` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `diet.slot.dinner` | `apps/mobile/src/diet/__tests__/MealReviewSaveFailure.test.tsx` |
| `diet.slot.lateNight` | `apps/mobile/src/diet/__tests__/MealPartyPicker.test.tsx` |
| `diet.slot.lunch` | `apps/mobile/src/diet/__tests__/MealCarouselOwnership.test.tsx` |
| `diet.slot.snack` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyMealLinkEdits.sqlite.test.tsx` |
| `diet.takePhoto` | none |
| `diet.time.edit` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `diet.time.future` | none |
| `diet.time.importedNotice` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `diet.time.mealTime` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `diet.time.restore` | none |
| `diet.time.save` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `diet.time.source.asset` | none |
| `diet.time.source.camera` | none |
| `diet.time.source.exif` | `apps/mobile/src/diet/__tests__/MealDetailTitleFocus.test.tsx` |
| `diet.time.source.imported` | `apps/mobile/src/diet/__tests__/MealTimeCompactActions.test.tsx` |
| `diet.time.source.manual` | `apps/mobile/src/diet/__tests__/MealDetailPhotoOverlay.sqlite.test.tsx` |
| `diet.title` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `diet.undo` | `apps/mobile/src/diet/__tests__/DietDeletePlace.test.tsx` |
| `diet.undoAccessibility` | `apps/mobile/src/diet/__tests__/DietDeletePlace.test.tsx` |
| `diet.week.dayWithMeals` | `apps/mobile/src/diet/__tests__/mealPhotoLossScreens.test.tsx` |
| `disclosureGroup.calendar` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `disclosureGroup.calendarLine` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `disclosureGroup.calendarTargetLine` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `disclosureGroup.callAudioLine` | `apps/mobile/src/agent/execution/__tests__/callRowTargets.test.tsx` |
| `disclosureGroup.callFeeLine` | `apps/mobile/src/agent/execution/__tests__/callRowTargets.test.tsx` |
| `disclosureGroup.callLine` | `apps/mobile/src/agent/execution/__tests__/callRowTargets.test.tsx` |
| `disclosureGroup.callRecordsLine` | `apps/mobile/src/agent/execution/__tests__/callRowTargets.test.tsx` |
| `disclosureGroup.continuingLine` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `disclosureGroup.conversation` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `disclosureGroup.conversationLine` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `disclosureGroup.dayPhotos` | `apps/mobile/src/diet/__tests__/geminiDietSelectionDispatch.test.tsx` |
| `disclosureGroup.fileLine` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentSingleTap.test.tsx` |
| `disclosureGroup.fileTextLine` | `apps/mobile/e2e/__tests__/externalConsentProbe.test.tsx` |
| `disclosureGroup.files` | `apps/mobile/e2e/__tests__/externalConsentProbe.test.tsx` |
| `disclosureGroup.mealPhotos` | `apps/mobile/src/providers/selection/__tests__/FeatureMenuCatalogOwnership.test.tsx` |
| `disclosureGroup.meals` | `apps/mobile/src/providers/selection/__tests__/MealRecordsSettingsConsent.sqlite.test.tsx` |
| `disclosureGroup.mealsLine` | `apps/mobile/src/providers/selection/__tests__/MealRecordsSettingsConsent.sqlite.test.tsx` |
| `disclosureGroup.medical` | `apps/mobile/__tests__/LiteratureSettingsProbe.test.tsx` |
| `disclosureGroup.photos` | `apps/mobile/src/providers/selection/__tests__/FeatureMenuCatalogOwnership.test.tsx` |
| `disclosureGroup.photosFee` | `apps/mobile/src/providers/selection/__tests__/FeatureMenuCatalogOwnership.test.tsx` |
| `disclosureGroup.photosLine` | `apps/mobile/src/providers/selection/__tests__/FeatureMenuCatalogOwnership.test.tsx` |
| `disclosureGroup.reportPhotos` | `apps/mobile/e2e/__tests__/externalConsentProbe.test.tsx` |
| `disclosureGroup.search` | `apps/mobile/__tests__/LiteratureSettingsProbe.test.tsx` |
| `disclosureGroup.searchLine` | `apps/mobile/__tests__/LiteratureSettingsProbe.test.tsx` |
| `disclosureGroup.sentPhotos` | `apps/mobile/e2e/__tests__/externalConsentProbe.test.tsx` |
| `disclosureGroup.web` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheetLayout.test.tsx` |
| `diseaseHypotheses.contrary` | `apps/mobile/src/diseaseHypotheses/__tests__/DiseaseResultSourceFooter.test.tsx` |
| `diseaseHypotheses.missingData` | `apps/mobile/src/diseaseHypotheses/__tests__/SummaryOmissionNotice.test.tsx` |
| `diseaseHypotheses.noAdditionalInfo` | `apps/mobile/src/aiFeatures/integration/__tests__/diseaseConversationPhotosUsed.sqlite.test.tsx` |
| `diseaseHypotheses.noContrary` | `apps/mobile/src/aiFeatures/integration/__tests__/diseaseConversationPhotosUsed.sqlite.test.tsx` |
| `diseaseHypotheses.source` | none |
| `diseaseHypotheses.summaryScope` | `apps/mobile/src/diseaseHypotheses/__tests__/SummaryOmissionNotice.test.tsx` |
| `diseaseHypotheses.supporting` | `apps/mobile/src/diseaseHypotheses/__tests__/SummaryOmissionNotice.test.tsx` |
| `diseaseHypotheses.uncertainty` | `apps/mobile/src/diseaseHypotheses/__tests__/SummaryOmissionNotice.test.tsx` |
| `encounterReview.approvalExpired` | `apps/mobile/src/encounterReview/__tests__/RecordingReviewProtectionGesture.sqlite.test.tsx` |
| `encounterReview.boundary` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `encounterReview.cancel` | `apps/mobile/src/encounterReview/__tests__/EncounterReviewRouteActions.test.tsx` |
| `encounterReview.cancelled` | `apps/mobile/src/encounterReview/__tests__/remoteLongEncounterReview.sqlite.test.tsx` |
| `encounterReview.candidatePage` | `apps/mobile/src/encounterReview/__tests__/EncounterCandidatePages.test.tsx` |
| `encounterReview.completedBatches` | `apps/mobile/src/encounterReview/__tests__/RecordingReviewOwnership.sqlite.test.tsx` |
| `encounterReview.consent-denied` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `encounterReview.denied` | `apps/mobile/src/encounterReview/__tests__/LongReviewGestureOwnership.sqlite.test.tsx` |
| `encounterReview.deny` | `apps/mobile/src/encounterReview/__tests__/EncounterReviewRouteActions.test.tsx` |
| `encounterReview.dosage` | `apps/mobile/src/encounterReview/__tests__/inputObservation.test.tsx` |
| `encounterReview.empty` | `apps/mobile/src/encounterReview/__tests__/RecordingReviewOwnership.sqlite.test.tsx` |
| `encounterReview.exclude` | `apps/mobile/src/encounterReview/__tests__/inputObservation.test.tsx` |
| `encounterReview.idle` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `encounterReview.include` | `apps/mobile/src/encounterReview/__tests__/EncounterCandidatePages.test.tsx` |
| `encounterReview.invalid-candidates` | `apps/mobile/src/encounterReview/__tests__/failedEncounterReopen.sqlite.test.tsx` |
| `encounterReview.loading` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `encounterReview.model-unavailable` | `apps/mobile/src/encounterReview/__tests__/longEncounterStartSelection.sqlite.test.tsx` |
| `encounterReview.nextCandidates` | `apps/mobile/src/encounterReview/__tests__/EncounterCandidatePages.test.tsx` |
| `encounterReview.no-transcript` | `apps/mobile/src/routes/__tests__/RecordingReviewActionOrder.test.tsx` |
| `encounterReview.pending` | `apps/mobile/src/encounterReview/__tests__/ProtectedEncounterRestore.sqlite.test.tsx` |
| `encounterReview.previousCandidates` | `apps/mobile/src/encounterReview/__tests__/EncounterCandidatePages.test.tsx` |
| `encounterReview.request-failed` | `apps/mobile/src/encounterReview/__tests__/failedEncounterRequest.sqlite.test.tsx` |
| `encounterReview.restart` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `encounterReview.restore` | `apps/mobile/src/encounterReview/__tests__/ProtectedEncounterRestore.sqlite.test.tsx` |
| `encounterReview.review-capacity` | none |
| `encounterReview.running` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `encounterReview.save` | `apps/mobile/src/encounterReview/__tests__/EncounterReviewRouteActions.test.tsx` |
| `encounterReview.saved` | `apps/mobile/src/encounterReview/__tests__/remoteShortEncounterReview.sqlite.test.tsx` |
| `encounterReview.saving` | `apps/mobile/src/encounterReview/__tests__/remoteShortEncounterReview.sqlite.test.tsx` |
| `encounterReview.selection-required` | `apps/mobile/src/encounterReview/__tests__/RecordingReviewOwnership.sqlite.test.tsx` |
| `encounterReview.start` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `encounterReview.text` | `apps/mobile/src/encounterReview/__tests__/inputObservation.test.tsx` |
| `encounterReview.title` | `apps/mobile/src/encounterReview/__tests__/encounterPermissionLoss.sqlite.test.tsx` |
| `encounterReview.transcript-too-long` | none |
| `encounterReview.unavailable` | `apps/mobile/src/encounterReview/__tests__/ProtectedEncounterRestore.sqlite.test.tsx` |
| `evidenceSource.appointment` | `apps/mobile/src/aiFeatures/integration/__tests__/savedAnswerSourceScreen.sqlite.test.tsx` |
| `evidenceSource.caution` | `apps/mobile/src/aiFeatures/integration/__tests__/conversationPhotoSourceDetail.sqlite.test.tsx` |
| `evidenceSource.changedSource` | none |
| `evidenceSource.completion` | none |
| `evidenceSource.confirmed` | none |
| `evidenceSource.conversationAttachments` | none |
| `evidenceSource.conversationImage` | `apps/mobile/src/aiFeatures/integration/__tests__/diseaseConversationPhotosUsed.sqlite.test.tsx` |
| `evidenceSource.conversationPhoto` | `apps/mobile/src/aiFeatures/integration/__tests__/conversationPhotoSourceDetail.sqlite.test.tsx` |
| `evidenceSource.conversationPhotoNotice` | `apps/mobile/src/aiFeatures/integration/__tests__/conversationPhotoSourceDetail.sqlite.test.tsx` |
| `evidenceSource.conversationPhotos` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportConversationLines.sqlite.test.tsx` |
| `evidenceSource.correctionNote` | none |
| `evidenceSource.currentSource` | `apps/mobile/src/aiFeatures/integration/__tests__/failedDailyReportSources.sqlite.test.tsx` |
| `evidenceSource.diagnosisHistory` | none |
| `evidenceSource.dose` | `apps/mobile/src/aiFeatures/integration/__tests__/NextVisitQuestionsRoute.test.tsx` |
| `evidenceSource.doseStatus` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceVisualStates.test.tsx` |
| `evidenceSource.effectiveDate` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.encounter` | `apps/mobile/src/diseaseHypotheses/__tests__/SummaryOmissionNotice.test.tsx` |
| `evidenceSource.excerpt` | `apps/mobile/src/aiFeatures/integration/__tests__/medicalDocumentSourceRender.sqlite.test.tsx` |
| `evidenceSource.excludedMeals` | none |
| `evidenceSource.generatedAt` | `apps/mobile/src/aiFeatures/integration/__tests__/failedDailyReportSources.sqlite.test.tsx` |
| `evidenceSource.manualHistory` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.meal` | none |
| `evidenceSource.meal.auth` | none |
| `evidenceSource.meal.empty` | none |
| `evidenceSource.meal.invalid_response` | none |
| `evidenceSource.meal.not_found` | none |
| `evidenceSource.meal.offline` | none |
| `evidenceSource.meal.quota` | none |
| `evidenceSource.meal.running` | none |
| `evidenceSource.meal.timeout` | none |
| `evidenceSource.mealLimit` | none |
| `evidenceSource.mealNotUsed` | none |
| `evidenceSource.mealPermission` | none |
| `evidenceSource.mealReason` | none |
| `evidenceSource.mealRecord` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyMealLinkEdits.sqlite.test.tsx` |
| `evidenceSource.mealSlot` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyMealLinkEdits.sqlite.test.tsx` |
| `evidenceSource.mealTime` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyMealLinkEdits.sqlite.test.tsx` |
| `evidenceSource.medicationAssertion` | none |
| `evidenceSource.medicationContext` | none |
| `evidenceSource.medicationDefinition` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceVisualStates.test.tsx` |
| `evidenceSource.notClinicianConfirmed` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.note` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.observation` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceHealthMeasurement.test.tsx` |
| `evidenceSource.photoOmitted.budget` | none |
| `evidenceSource.photoOmitted.missing` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportConversationLines.sqlite.test.tsx` |
| `evidenceSource.photoOmitted.permission` | none |
| `evidenceSource.photoOmitted.unavailable` | none |
| `evidenceSource.photoOmitted.unreadable` | none |
| `evidenceSource.photoOmitted.unsupported` | none |
| `evidenceSource.photoText` | none |
| `evidenceSource.priorAnswerNotice` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.priorConversation` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.priorResult` | `apps/mobile/src/aiFeatures/integration/__tests__/failedDailyReportSources.sqlite.test.tsx` |
| `evidenceSource.priorResultNotice` | `apps/mobile/src/aiFeatures/integration/__tests__/failedDailyReportSources.sqlite.test.tsx` |
| `evidenceSource.procedure` | none |
| `evidenceSource.question` | `apps/mobile/src/memory/__tests__/SavedVisitQuestionBookmark.sqlite.test.tsx` |
| `evidenceSource.recordKind` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.recordedDate` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.recording` | none |
| `evidenceSource.reviewState` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.reviewedMemory` | `apps/mobile/src/memory/__tests__/savedMemoryTexts.test.tsx` |
| `evidenceSource.savedContent` | none |
| `evidenceSource.source` | `apps/mobile/src/aiFeatures/integration/__tests__/conversationPhotoSourceDetail.sqlite.test.tsx` |
| `evidenceSource.sourceDates` | none |
| `evidenceSource.sourceRecord` | `apps/mobile/src/aiFeatures/integration/__tests__/medicalDocumentSourceRender.sqlite.test.tsx` |
| `evidenceSource.sourceStatus` | `apps/mobile/src/aiFeatures/integration/__tests__/failedDailyReportSources.sqlite.test.tsx` |
| `evidenceSource.symptom` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `evidenceSource.transcript` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportTranscriptCoverage.test.tsx` |
| `evidenceSource.unavailableSource` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `evidenceSource.uncertainty` | `apps/mobile/src/aiFeatures/integration/__tests__/failedDailyReportSources.sqlite.test.tsx` |
| `evidenceSource.unknown` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.usedConversationPhoto` | none |
| `evidenceSource.usedConversationPhotos` | none |
| `evidenceSource.usedConversationPhotosHeading` | `apps/mobile/src/aiFeatures/integration/__tests__/diseaseConversationPhotosUsed.sqlite.test.tsx` |
| `evidenceSource.usedConversationPhotosNote` | `apps/mobile/src/aiFeatures/integration/__tests__/diseaseConversationPhotosUsed.sqlite.test.tsx` |
| `evidenceSource.userReported` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceSource.visitBrief` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedRecaps.test.tsx` |
| `evidenceSource.visitQuestion` | `apps/mobile/src/ragConversation/__tests__/ConversationArchivedVisitInline.sqlite.test.tsx` |
| `evidenceValue.audioRangeSpoken` | none |
| `evidenceValue.duration` | none |
| `evidenceValue.durationHours` | none |
| `evidenceValue.durationUnit.hours` | none |
| `evidenceValue.durationUnit.minutes` | none |
| `evidenceValue.durationUnit.seconds` | none |
| `evidenceValue.enumLabels.assertionKind.current_medication_confirmation` | none |
| `evidenceValue.enumLabels.assertionKind.prescribed` | none |
| `evidenceValue.enumLabels.concept.HKCategoryTypeIdentifierSleepAnalysis` | `apps/mobile/src/generatedReports/__tests__/GeneratedHealthSummaryReadingLayout.test.tsx` |
| `evidenceValue.enumLabels.concept.blood pressure diastolic` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportOwnerFeedbackRoundTrip.sqlite.test.tsx` |
| `evidenceValue.enumLabels.concept.blood pressure systolic` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `evidenceValue.enumLabels.concept.blood_glucose` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDayGuidanceRoundTrip.sqlite.test.tsx` |
| `evidenceValue.enumLabels.concept.blood_pressure_diastolic` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportOwnerFeedbackRoundTrip.sqlite.test.tsx` |
| `evidenceValue.enumLabels.concept.blood_pressure_systolic` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `evidenceValue.enumLabels.concept.body_mass` | `apps/mobile/src/routes/overview/SelectedOverviewBodyMass.sqlite.test.tsx` |
| `evidenceValue.enumLabels.concept.body_temperature` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDayGuidanceRoundTrip.sqlite.test.tsx` |
| `evidenceValue.enumLabels.concept.heart_rate` | `apps/mobile/src/generatedReports/__tests__/savedHealthSummaryArchive.test.tsx` |
| `evidenceValue.enumLabels.concept.oxygen_saturation` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportDayGuidanceRoundTrip.sqlite.test.tsx` |
| `evidenceValue.enumLabels.concept.resting_heart_rate` | `apps/mobile/src/routes/overview/OverviewHeartPanelSectionTimeout.test.tsx` |
| `evidenceValue.enumLabels.concept.sleep` | `apps/mobile/src/generatedReports/__tests__/GeneratedHealthSummaryReadingLayout.test.tsx` |
| `evidenceValue.enumLabels.concept.step_count` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportContent.test.tsx` |
| `evidenceValue.enumLabels.concept.weight` | `apps/mobile/src/routes/overview/SelectedOverviewBodyMass.sqlite.test.tsx` |
| `evidenceValue.enumLabels.encounterKind.emergency` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentAction.sqlite.test.tsx` |
| `evidenceValue.enumLabels.encounterKind.inpatient` | none |
| `evidenceValue.enumLabels.encounterKind.other` | `apps/mobile/src/healthkit/__tests__/MedicationMonthAutomaticImport.sqlite.test.tsx` |
| `evidenceValue.enumLabels.encounterKind.outpatient` | `apps/mobile/src/routes/__tests__/OverviewRoute.test.tsx` |
| `evidenceValue.enumLabels.encounterKind.telehealth` | none |
| `evidenceValue.enumLabels.encounterKind.urgent_care` | none |
| `evidenceValue.enumLabels.eventKind.administered` | none |
| `evidenceValue.enumLabels.eventKind.missed` | none |
| `evidenceValue.enumLabels.eventKind.observed` | none |
| `evidenceValue.enumLabels.eventKind.taken` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceVisualStates.test.tsx` |
| `evidenceValue.enumLabels.kind.boolean` | none |
| `evidenceValue.enumLabels.kind.preference` | `apps/mobile/src/memory/__tests__/SavedMemoryDetail.test.tsx` |
| `evidenceValue.enumLabels.kind.quantity` | none |
| `evidenceValue.enumLabels.kind.reviewed_interaction` | none |
| `evidenceValue.enumLabels.kind.task_context` | none |
| `evidenceValue.enumLabels.kind.text` | none |
| `evidenceValue.enumLabels.observationKind.allergy` | none |
| `evidenceValue.enumLabels.observationKind.diagnosis` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `evidenceValue.enumLabels.observationKind.measurement` | `apps/mobile/src/routes/overview/SelectedOverviewBodyMass.sqlite.test.tsx` |
| `evidenceValue.enumLabels.observationKind.other` | `apps/mobile/src/healthkit/__tests__/MedicationMonthAutomaticImport.sqlite.test.tsx` |
| `evidenceValue.enumLabels.observationKind.procedure` | none |
| `evidenceValue.enumLabels.observationStatus.not_interacted` | none |
| `evidenceValue.enumLabels.observationStatus.not_logged` | `apps/mobile/src/routes/overview/OverviewBloodPressureTile.test.tsx` |
| `evidenceValue.enumLabels.observationStatus.notification_not_sent` | none |
| `evidenceValue.enumLabels.observationStatus.skipped` | none |
| `evidenceValue.enumLabels.observationStatus.snoozed` | none |
| `evidenceValue.enumLabels.observationStatus.taken` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceVisualStates.test.tsx` |
| `evidenceValue.enumLabels.observationStatus.unknown` | `apps/mobile/src/routes/overview/OverviewSleepStageTimeline.test.tsx` |
| `evidenceValue.enumLabels.origin.caregiver_reported` | none |
| `evidenceValue.enumLabels.origin.clinician_recorded` | none |
| `evidenceValue.enumLabels.origin.derived` | none |
| `evidenceValue.enumLabels.origin.device_recorded` | `apps/mobile/__tests__/AppSettingsPrivacy.test.tsx` |
| `evidenceValue.enumLabels.origin.imported` | none |
| `evidenceValue.enumLabels.origin.user_reported` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UILocalDraft.integration.test.tsx` |
| `evidenceValue.enumLabels.priority.important` | `apps/mobile/__tests__/visitQuestionsProbeCitationIdentity.test.tsx` |
| `evidenceValue.enumLabels.priority.routine` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIInlineRichText.test.tsx` |
| `evidenceValue.enumLabels.reviewState.human_reviewed` | none |
| `evidenceValue.enumLabels.reviewState.user_confirmed` | `apps/mobile/src/memory/__tests__/SavedMemoryReadingLayout.test.tsx` |
| `evidenceValue.enumLabels.scheduleType.as_needed` | none |
| `evidenceValue.enumLabels.scheduleType.scheduled` | none |
| `evidenceValue.enumLabels.sourceKind.audio_recording` | `apps/mobile/src/ragConversation/__tests__/retainedRecap.sqlite.test.tsx` |
| `evidenceValue.enumLabels.sourceKind.caregiver_note` | none |
| `evidenceValue.enumLabels.sourceKind.clinician_note` | none |
| `evidenceValue.enumLabels.sourceKind.device_export` | `apps/mobile/src/aiFeatures/integration/__tests__/PersonalSourceSheet.test.tsx` |
| `evidenceValue.enumLabels.sourceKind.imaging_report` | none |
| `evidenceValue.enumLabels.sourceKind.lab_report` | `apps/mobile/src/aiFeatures/integration/__tests__/conversationPhotoSourceDetail.sqlite.test.tsx` |
| `evidenceValue.enumLabels.sourceKind.medical_document` | `apps/mobile/src/layout/__tests__/TitleBlurSurfaceSingleSheet.test.tsx` |
| `evidenceValue.enumLabels.sourceKind.other` | `apps/mobile/src/healthkit/__tests__/MedicationMonthAutomaticImport.sqlite.test.tsx` |
| `evidenceValue.enumLabels.sourceKind.prescription` | none |
| `evidenceValue.enumLabels.sourceKind.user_note` | `apps/mobile/src/generatedReports/__tests__/SavedVisitRecordsSource.sqlite.test.tsx` |
| `evidenceValue.enumLabels.status.available` | none |
| `evidenceValue.enumLabels.status.cancelled` | `apps/mobile/src/ragConversation/__tests__/ConversationPreflightComposer.test.tsx` |
| `evidenceValue.enumLabels.status.completed` | `apps/mobile/src/assistantAppearance/__tests__/StartupAppearanceLayout.test.tsx` |
| `evidenceValue.enumLabels.status.needs_review` | none |
| `evidenceValue.enumLabels.status.reviewed` | none |
| `evidenceValue.enumLabels.status.scheduled` | `apps/mobile/src/aiFeatures/integration/__tests__/savedAnswerSourceScreen.sqlite.test.tsx` |
| `evidenceValue.enumLabels.status.unavailable` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `evidenceValue.enumLabels.status.unreviewed` | none |
| `evidenceValue.enumLabels.system.healthkit` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportSourceOpenOwner.test.tsx` |
| `evidenceValue.fieldLabels.amount` | none |
| `evidenceValue.fieldLabels.assertionKind` | none |
| `evidenceValue.fieldLabels.audioRange` | none |
| `evidenceValue.fieldLabels.bodySite` | `apps/mobile/src/aiFeatures/integration/__tests__/conversationEvidenceSourceOpen.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.calendarEventSnapshot` | `apps/mobile/src/aiFeatures/integration/__tests__/savedAnswerSourceScreen.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.clinicLabel` | `apps/mobile/src/aiFeatures/integration/__tests__/savedAnswerSourceScreen.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.concept` | `apps/mobile/src/ragConversation/__tests__/ArchivedWeightedCards.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.createdAt` | none |
| `evidenceValue.fieldLabels.description` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIFlexibleControls.integration.test.tsx` |
| `evidenceValue.fieldLabels.device` | none |
| `evidenceValue.fieldLabels.displayText` | none |
| `evidenceValue.fieldLabels.dosageInstruction` | none |
| `evidenceValue.fieldLabels.dose` | none |
| `evidenceValue.fieldLabels.durationMinutes` | none |
| `evidenceValue.fieldLabels.effectiveAt` | `apps/mobile/src/aiFeatures/integration/__tests__/PersonalSourceSheet.test.tsx` |
| `evidenceValue.fieldLabels.encounterKind` | none |
| `evidenceValue.fieldLabels.endedAt` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportContent.test.tsx` |
| `evidenceValue.fieldLabels.endsAt` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportContent.test.tsx` |
| `evidenceValue.fieldLabels.eventKind` | none |
| `evidenceValue.fieldLabels.generalForm` | none |
| `evidenceValue.fieldLabels.hasSchedule` | none |
| `evidenceValue.fieldLabels.ingestedAt` | none |
| `evidenceValue.fieldLabels.isAllDay` | `apps/mobile/src/aiFeatures/integration/__tests__/savedAnswerSourceScreen.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.isArchived` | none |
| `evidenceValue.fieldLabels.kind` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `evidenceValue.fieldLabels.language` | `apps/mobile/src/routes/__tests__/SettingsChatGPTRefreshAuth.test.tsx` |
| `evidenceValue.fieldLabels.manufacturer` | none |
| `evidenceValue.fieldLabels.medicationName` | none |
| `evidenceValue.fieldLabels.model` | `apps/mobile/src/ragConversation/__tests__/GeneratedPatternPicker.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.name` | `apps/mobile/src/assistantAppearance/__tests__/AssistantProfileSharedCenter.test.tsx` |
| `evidenceValue.fieldLabels.nickname` | none |
| `evidenceValue.fieldLabels.note` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIFlexibleControls.integration.test.tsx` |
| `evidenceValue.fieldLabels.notes` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIFlexibleControls.integration.test.tsx` |
| `evidenceValue.fieldLabels.observationKind` | none |
| `evidenceValue.fieldLabels.observationStatus` | none |
| `evidenceValue.fieldLabels.origin` | none |
| `evidenceValue.fieldLabels.pageNumber` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIReplacement.integration.test.tsx` |
| `evidenceValue.fieldLabels.priority` | none |
| `evidenceValue.fieldLabels.productType` | none |
| `evidenceValue.fieldLabels.publicationDate` | none |
| `evidenceValue.fieldLabels.question` | `apps/mobile/src/ragConversation/__tests__/ConversationFailurePresentation.test.tsx` |
| `evidenceValue.fieldLabels.questionText` | `apps/mobile/src/ragConversation/__tests__/ConversationArchivedVisitInline.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.rationale` | none |
| `evidenceValue.fieldLabels.reason` | `apps/mobile/src/routes/VisitDayQuestionsReadingParity.test.tsx` |
| `evidenceValue.fieldLabels.recordedAt` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportClearPendingRead.test.tsx` |
| `evidenceValue.fieldLabels.recordingDurationMs` | none |
| `evidenceValue.fieldLabels.resolvedAt` | none |
| `evidenceValue.fieldLabels.reviewState` | `apps/mobile/src/recording/__tests__/SavedRecordingDetailReturnReproduction.test.tsx` |
| `evidenceValue.fieldLabels.route` | none |
| `evidenceValue.fieldLabels.scheduleType` | none |
| `evidenceValue.fieldLabels.scheduledAt` | none |
| `evidenceValue.fieldLabels.severity` | none |
| `evidenceValue.fieldLabels.sourceKind` | `apps/mobile/src/aiFeatures/integration/__tests__/medicalDocumentSourceRender.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.sourceName` | none |
| `evidenceValue.fieldLabels.sourceRepresentation` | none |
| `evidenceValue.fieldLabels.sourceVersion` | none |
| `evidenceValue.fieldLabels.startedAt` | `apps/mobile/src/routes/overview/OverviewRecentChangesSources.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.status` | `apps/mobile/src/routes/__tests__/SettingsDailyReportMemorySection.test.tsx` |
| `evidenceValue.fieldLabels.summary` | none |
| `evidenceValue.fieldLabels.system` | none |
| `evidenceValue.fieldLabels.text` | `apps/mobile/src/aiFeatures/integration/__tests__/dailyReportAnalysis.test.tsx` |
| `evidenceValue.fieldLabels.timeZoneIdentifier` | `apps/mobile/src/aiFeatures/integration/__tests__/savedAnswerSourceScreen.sqlite.test.tsx` |
| `evidenceValue.fieldLabels.title` | `apps/mobile/src/recording/__tests__/RecordingTitleAction.test.tsx` |
| `evidenceValue.fieldLabels.unit` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `evidenceValue.fieldLabels.value` | `apps/mobile/src/routes/overview/HealthPatternResultBody.test.tsx` |
| `evidenceValue.no` | `apps/mobile/src/aiFeatures/integration/__tests__/savedAnswerSourceScreen.sqlite.test.tsx` |
| `evidenceValue.sourceRepresentation` | none |
| `evidenceValue.yes` | none |
| `externalMedicalEvidence.answer.publicLiteratureDisclaimer` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `externalMedicalEvidence.answer.publicWebDisclaimer` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIPublicPlan.integration.test.tsx` |
| `externalMedicalEvidence.authorUnknown` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceReadingFlow.test.tsx` |
| `externalMedicalEvidence.consent` | none |
| `externalMedicalEvidence.consentRequired` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceScreen.test.tsx` |
| `externalMedicalEvidence.description` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceRouteActions.test.tsx` |
| `externalMedicalEvidence.empty` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceRouteActions.test.tsx` |
| `externalMedicalEvidence.literature.exposure.physicalActivity` | none |
| `externalMedicalEvidence.literature.exposure.sedentaryBehavior` | none |
| `externalMedicalEvidence.literature.exposure.shortSleep` | none |
| `externalMedicalEvidence.literature.exposure.shortSleepDuration` | none |
| `externalMedicalEvidence.literature.exposure.sleep` | none |
| `externalMedicalEvidence.literature.exposure.smoking` | none |
| `externalMedicalEvidence.literature.outcome.bloodPressure` | none |
| `externalMedicalEvidence.literature.outcome.depressiveSymptoms` | none |
| `externalMedicalEvidence.literature.outcome.healthOutcomes` | none |
| `externalMedicalEvidence.literature.outcome.obesity` | none |
| `externalMedicalEvidence.literature.outcome.sleepQuality` | none |
| `externalMedicalEvidence.literature.population.adolescents` | none |
| `externalMedicalEvidence.literature.population.adults` | none |
| `externalMedicalEvidence.literature.population.children` | none |
| `externalMedicalEvidence.literature.population.olderAdults` | none |
| `externalMedicalEvidence.literature.qualitativeSummary` | none |
| `externalMedicalEvidence.literature.relevanceAndLimitsUnknown` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `externalMedicalEvidence.literature.selectedSentence` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `externalMedicalEvidence.literature.sentenceMeaningUnknown` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `externalMedicalEvidence.literature.sentenceRolesAndOutcomeUnknown` | none |
| `externalMedicalEvidence.literature.statistic.hazardRatio` | none |
| `externalMedicalEvidence.literature.statistic.oddsRatio` | none |
| `externalMedicalEvidence.literature.statistic.riskRatio` | none |
| `externalMedicalEvidence.literature.statisticLine` | none |
| `externalMedicalEvidence.literature.statisticsHeading` | none |
| `externalMedicalEvidence.literature.statisticsOutcomeUnknown` | none |
| `externalMedicalEvidence.loading` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceRouteActions.test.tsx` |
| `externalMedicalEvidence.open` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceReadingFlow.test.tsx` |
| `externalMedicalEvidence.placeholder` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceRouteActions.test.tsx` |
| `externalMedicalEvidence.publicSearchConsentNotice` | none |
| `externalMedicalEvidence.publicSearchEmptyNotice` | none |
| `externalMedicalEvidence.publicSearchKeyUnavailable` | `apps/mobile/src/generatedReports/__tests__/PossibilityConsultedSources.sqlite.test.tsx` |
| `externalMedicalEvidence.publicSearchLaterFailedNotice` | none |
| `externalMedicalEvidence.publicSearchRecipient` | none |
| `externalMedicalEvidence.publicSearchRecipientDisplay` | none |
| `externalMedicalEvidence.publicSearchSourceTitle` | `apps/mobile/src/ragConversation/__tests__/CompletedAnswerCleanupInterruption.sqlite.test.tsx` |
| `externalMedicalEvidence.publicSearchUnavailableNotice` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIAppNotice.integration.test.tsx` |
| `externalMedicalEvidence.publicationDate` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceReadingFlow.test.tsx` |
| `externalMedicalEvidence.queryConsentBody` | none |
| `externalMedicalEvidence.queryConsentCancel` | none |
| `externalMedicalEvidence.queryConsentConfirm` | none |
| `externalMedicalEvidence.queryConsentTitle` | none |
| `externalMedicalEvidence.retrievedAt` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceReadingFlow.test.tsx` |
| `externalMedicalEvidence.search` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceRouteActions.test.tsx` |
| `externalMedicalEvidence.selectResult` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceRouteActions.test.tsx` |
| `externalMedicalEvidence.source` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceReadingFlow.test.tsx` |
| `externalMedicalEvidence.source.literatureFallbackTitle` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `externalMedicalEvidence.source.openHint` | `apps/mobile/src/ragConversation/__tests__/ConversationBubbleCopy.test.tsx` |
| `externalMedicalEvidence.source.provenance` | `apps/mobile/src/ragConversation/__tests__/ConversationBubbleCopy.test.tsx` |
| `externalMedicalEvidence.source.providerCompact` | `apps/mobile/src/ragConversation/__tests__/ConversationBubbleCopy.test.tsx` |
| `externalMedicalEvidence.source.retrievedAtInline` | none |
| `externalMedicalEvidence.title` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceRouteActions.test.tsx` |
| `externalMedicalEvidence.unavailable` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceReadingFlow.test.tsx` |
| `externalMedicalEvidence.unknownDate` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceReadingFlow.test.tsx` |
| `externalMedicalEvidence.updatedDate` | `apps/mobile/src/externalMedicalEvidence/__tests__/ExternalMedicalEvidenceReadingFlow.test.tsx` |
| `healthContextCopy.activityUnknown` | `apps/mobile/src/ragConversation/__tests__/ConversationPossibilityIndependentOptionalLiteratureCold.sqlite.test.tsx` |
| `healthContextCopy.aggregatePeriod` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.aggregatedApproximation` | none |
| `healthContextCopy.aggregationBasis` | none |
| `healthContextCopy.awake` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `healthContextCopy.bodyMass` | `apps/mobile/src/routes/overview/SelectedOverviewBodyMass.sqlite.test.tsx` |
| `healthContextCopy.comparisonValue` | none |
| `healthContextCopy.comparisonWeek` | none |
| `healthContextCopy.confirmedMedication` | none |
| `healthContextCopy.countValue` | none |
| `healthContextCopy.daysRatio` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.daysValue` | none |
| `healthContextCopy.daysWithDoseRecords` | none |
| `healthContextCopy.diastolic` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportOwnerFeedbackRoundTrip.sqlite.test.tsx` |
| `healthContextCopy.dosageInstruction` | none |
| `healthContextCopy.doseCounts` | none |
| `healthContextCopy.doseRecords` | none |
| `healthContextCopy.heartActivityNotice` | none |
| `healthContextCopy.heartRate` | `apps/mobile/src/generatedReports/__tests__/savedHealthSummaryArchive.test.tsx` |
| `healthContextCopy.inBed` | none |
| `healthContextCopy.informationKind` | none |
| `healthContextCopy.interpretation` | none |
| `healthContextCopy.latestMeasurement` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.meanDailyMeans` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.meanDailySampleSum` | none |
| `healthContextCopy.meanSleepMinutes` | none |
| `healthContextCopy.minutesValue` | none |
| `healthContextCopy.missingDoseNotice` | none |
| `healthContextCopy.noCalculation` | none |
| `healthContextCopy.noWorkoutOverlap` | none |
| `healthContextCopy.ordinaryHeartRate` | `apps/mobile/src/routes/overview/OverviewHeartPanelSectionTimeout.test.tsx` |
| `healthContextCopy.period` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.periodRecords` | none |
| `healthContextCopy.prescription` | none |
| `healthContextCopy.readableComparisonValue` | none |
| `healthContextCopy.recordedAmount` | none |
| `healthContextCopy.recordedAt` | none |
| `healthContextCopy.recordedDays` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.registeredMedication` | none |
| `healthContextCopy.restingHeartRate` | none |
| `healthContextCopy.sampleCount` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.sampleRange` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.sampleSumNotice` | none |
| `healthContextCopy.scheduledAt` | none |
| `healthContextCopy.sleepCore` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `healthContextCopy.sleepDeep` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `healthContextCopy.sleepOverlapNotice` | none |
| `healthContextCopy.sleepREM` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `healthContextCopy.sleepRecords` | none |
| `healthContextCopy.sleepUnspecified` | none |
| `healthContextCopy.sourceTitle` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.status` | none |
| `healthContextCopy.steps` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportContent.test.tsx` |
| `healthContextCopy.symptomCounts` | none |
| `healthContextCopy.symptomRecords` | none |
| `healthContextCopy.systolic` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthContextCopy.timeZone` | `apps/mobile/src/aiFeatures/integration/__tests__/healthPeriodSourceAfterLock.sqlite.test.tsx` |
| `healthContextCopy.unknownMedication` | none |
| `healthContextCopy.unsupportedStage` | none |
| `healthContextCopy.walkingHeartRate` | `apps/mobile/src/routes/overview/OverviewHeartPanelSectionTimeout.test.tsx` |
| `healthContextCopy.workoutDuration` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceHealthMeasurement.test.tsx` |
| `healthContextCopy.workoutOverlap` | none |
| `healthPatterns.cancelled` | none |
| `healthPatterns.comparison.amountEarlier` | none |
| `healthPatterns.comparison.amountGroups` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthPatterns.comparison.amountHigher` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthPatterns.comparison.amountLater` | none |
| `healthPatterns.comparison.amountLower` | none |
| `healthPatterns.comparison.atClockMinute` | none |
| `healthPatterns.comparison.betweenClockMinutes` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `healthPatterns.comparison.chooseQuestion` | none |
| `healthPatterns.comparison.mealNightRule` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `healthPatterns.comparison.noClearDifference` | `apps/mobile/src/routes/overview/OverviewDensePattern.sqlite.test.tsx` |
| `healthPatterns.comparison.rule` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthPatterns.comparison.stepWorkoutRule` | none |
| `healthPatterns.comparison.timingEarlier` | none |
| `healthPatterns.comparison.timingGroups` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `healthPatterns.comparison.timingHigher` | none |
| `healthPatterns.comparison.timingLater` | none |
| `healthPatterns.comparison.timingLower` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `healthPatterns.comparison.timingRule` | none |
| `healthPatterns.comparison.weekpartEarlier` | none |
| `healthPatterns.comparison.weekpartGroups` | `apps/mobile/src/routes/overview/OverviewDensePattern.sqlite.test.tsx` |
| `healthPatterns.comparison.weekpartHigher` | `apps/mobile/src/routes/overview/OverviewDensePattern.sqlite.test.tsx` |
| `healthPatterns.comparison.weekpartLater` | none |
| `healthPatterns.comparison.weekpartLower` | none |
| `healthPatterns.comparison.weekpartRule` | `apps/mobile/src/routes/overview/OverviewDensePattern.sqlite.test.tsx` |
| `healthPatterns.comparison.weekpartSleepRule` | `apps/mobile/src/routes/overview/OverviewDensePattern.sqlite.test.tsx` |
| `healthPatterns.comparison.workoutClockStepsRule` | none |
| `healthPatterns.denied` | `apps/mobile/src/routes/overview/OverviewHealthPatternContent.test.tsx` |
| `healthPatterns.failed` | `apps/mobile/src/routes/overview/HealthPatternResultBody.test.tsx` |
| `healthPatterns.metric.asleep` | `apps/mobile/src/routes/overview/OverviewUnifiedPatternQuestions.test.tsx` |
| `healthPatterns.metric.bedtime` | `apps/mobile/src/routes/overview/OverviewMealSleepScope.sqlite.test.tsx` |
| `healthPatterns.metric.bodyMass` | `apps/mobile/src/routes/overview/OverviewPatternLeave.sqlite.test.tsx` |
| `healthPatterns.metric.deepSleep` | none |
| `healthPatterns.metric.diastolic` | `apps/mobile/src/routes/overview/OverviewPatternLeave.sqlite.test.tsx` |
| `healthPatterns.metric.firstMeal` | `apps/mobile/src/routes/overview/OverviewUnifiedPatternQuestions.test.tsx` |
| `healthPatterns.metric.lastMeal` | none |
| `healthPatterns.metric.remSleep` | none |
| `healthPatterns.metric.restingHeartRate` | none |
| `healthPatterns.metric.steps` | `apps/mobile/src/routes/overview/OverviewHealthPatternGeneration.test.tsx` |
| `healthPatterns.metric.systolic` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthPatterns.metric.wake` | `apps/mobile/src/routes/overview/OverviewSparsePattern.sqlite.test.tsx` |
| `healthPatterns.metric.walkingHeartRate` | none |
| `healthPatterns.metric.workoutActive` | none |
| `healthPatterns.metric.workoutElapsed` | none |
| `healthPatterns.metric.workoutEnd` | none |
| `healthPatterns.metric.workoutHeartRate` | none |
| `healthPatterns.metric.workoutSessions` | `apps/mobile/src/routes/overview/OverviewUnifiedPatternQuestions.test.tsx` |
| `healthPatterns.metric.workoutStart` | none |
| `healthPatterns.modelUnavailable` | `apps/mobile/src/routes/overview/OverviewPatternQuestionMinimum.test.tsx` |
| `healthPatterns.noQuestions` | `apps/mobile/src/routes/overview/OverviewHealthPatternContent.test.tsx` |
| `healthPatterns.nonComparable` | `apps/mobile/src/routes/overview/OverviewPatternQuestionMinimum.test.tsx` |
| `healthPatterns.observed.mean` | `apps/mobile/src/routes/overview/HealthPatternResultBody.test.tsx` |
| `healthPatterns.observed.nights` | none |
| `healthPatterns.observed.rule` | `apps/mobile/src/routes/overview/HealthPatternResultBody.test.tsx` |
| `healthPatterns.otherQuestions` | `apps/mobile/src/routes/overview/OverviewHealthPatternGeneration.test.tsx` |
| `healthPatterns.period` | `apps/mobile/src/routes/overview/OverviewHealthPatternContent.test.tsx` |
| `healthPatterns.preparing` | `apps/mobile/src/routes/overview/OverviewHealthPatternGeneration.test.tsx` |
| `healthPatterns.question.followingDay` | `apps/mobile/src/routes/overview/OverviewUnifiedPatternQuestions.test.tsx` |
| `healthPatterns.question.recordedSleep` | `apps/mobile/src/routes/overview/HealthPatternResultBody.test.tsx` |
| `healthPatterns.question.sameDay` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthPatterns.question.sameNight` | `apps/mobile/src/routes/overview/OverviewMealSleepScope.sqlite.test.tsx` |
| `healthPatterns.question.weekpart` | `apps/mobile/src/routes/overview/OverviewHealthPatternGeneration.test.tsx` |
| `healthPatterns.questions` | `apps/mobile/src/routes/overview/OverviewHealthPatternContent.test.tsx` |
| `healthPatterns.running` | `apps/mobile/src/routes/overview/OverviewHealthPatternContent.test.tsx` |
| `healthPatterns.savedPeriod` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthPatterns.savedPeriodDays` | none |
| `healthPatterns.savedUnavailable` | `apps/mobile/src/routes/overview/HealthPatternResultBody.test.tsx` |
| `healthPatterns.suggestedQuestion.comparisonDifference` | `apps/mobile/src/routes/overview/OverviewPatternProposals.sqlite.test.tsx` |
| `healthPatterns.suggestedQuestion.comparisonSimilarity` | none |
| `healthPatterns.suggestedQuestion.followingDay` | none |
| `healthPatterns.suggestedQuestion.outcomeDifference` | none |
| `healthPatterns.suggestedQuestion.outcomeSimilarity` | `apps/mobile/src/routes/overview/OverviewPatternProposals.sqlite.test.tsx` |
| `healthPatterns.suggestedQuestion.sameDay` | `apps/mobile/src/routes/overview/OverviewPatternProposals.sqlite.test.tsx` |
| `healthPatterns.suggestedQuestion.sameNight` | none |
| `healthPatterns.suggestedQuestion.weekpart` | `apps/mobile/src/routes/overview/OverviewPatternProposals.sqlite.test.tsx` |
| `healthPatterns.title` | `apps/mobile/src/ragConversation/__tests__/GeneratedPatternPicker.sqlite.test.tsx` |
| `healthPatterns.unit.bpm` | none |
| `healthPatterns.unit.kg` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthPatterns.unit.minutes` | none |
| `healthPatterns.unit.pressure` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportForegroundReturn.test.tsx` |
| `healthPatterns.unit.sessions` | none |
| `healthPatterns.unit.steps` | none |
| `healthRecords.category.all` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMonthLibrary.test.tsx` |
| `healthRecords.category.blood_pressure` | `apps/mobile/src/healthkit/__tests__/bloodPressureMixedConcepts.test.tsx` |
| `healthRecords.category.body_mass` | `apps/mobile/src/routes/overview/SelectedOverviewBodyMass.sqlite.test.tsx` |
| `healthRecords.category.heart_rate` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailRecordRow.test.tsx` |
| `healthRecords.category.medications` | `apps/mobile/src/healthkit/__tests__/HealthRecordsResponsiveDetails.test.tsx` |
| `healthRecords.category.other` | `apps/mobile/src/healthkit/__tests__/HealthRecordsResponsiveDetails.test.tsx` |
| `healthRecords.category.sleep` | `apps/mobile/src/healthkit/__tests__/HealthRecordsChartFirst.test.tsx` |
| `healthRecords.category.steps` | `apps/mobile/src/healthkit/__tests__/HealthRecordsProtectedContinuity.test.tsx` |
| `healthRecords.category.workouts` | `apps/mobile/src/routes/overview/SelectedOverviewWorkoutDuration.sqlite.test.tsx` |
| `healthRecords.categoryDetailTitle` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailScrollLane.test.tsx` |
| `healthRecords.categoryEmpty` | `apps/mobile/src/healthkit/__tests__/HealthRecordsResponsiveDetails.test.tsx` |
| `healthRecords.categoryNotLoaded` | `apps/mobile/src/healthkit/__tests__/HealthRecordsLibraryPaging.test.tsx` |
| `healthRecords.categoryPeriodSummary` | none |
| `healthRecords.chartEmpty` | none |
| `healthRecords.chartSummary` | none |
| `healthRecords.description` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `healthRecords.detail` | `apps/mobile/src/healthkit/__tests__/HealthRecordsChartFirst.test.tsx` |
| `healthRecords.detailDescription` | `apps/mobile/src/healthkit/__tests__/HealthRecordDetailRouteActions.test.tsx` |
| `healthRecords.detailEmpty` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailScrollLane.test.tsx` |
| `healthRecords.detailHint` | `apps/mobile/src/healthkit/__tests__/HealthRecordsChartFirst.test.tsx` |
| `healthRecords.detailOpenError` | `apps/mobile/src/routes/__tests__/RecordsRecoveryPageHeading.test.tsx` |
| `healthRecords.empty` | `apps/mobile/src/healthkit/__tests__/HealthRecordsWorkoutMonthHeartRate.test.tsx` |
| `healthRecords.error` | `apps/mobile/src/healthkit/__tests__/HealthRecordDetailRouteActions.test.tsx` |
| `healthRecords.eventSummary` | none |
| `healthRecords.heartRatePreviewCoverage` | none |
| `healthRecords.incompleteBloodPressure` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailScreen.test.tsx` |
| `healthRecords.latestBloodPressure` | none |
| `healthRecords.loadOlder` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailScreen.test.tsx` |
| `healthRecords.loadedCategoryPeriodSummary` | none |
| `healthRecords.loadedRecordCount` | `apps/mobile/src/healthkit/__tests__/HealthRecordDetailRouteActions.test.tsx` |
| `healthRecords.loading` | `apps/mobile/src/healthkit/__tests__/WorkoutForegroundDerivedInspection.sqlite.test.tsx` |
| `healthRecords.measuredAt` | none |
| `healthRecords.measuredOnly` | `apps/mobile/src/healthkit/__tests__/bloodPressureMixedConcepts.test.tsx` |
| `healthRecords.medicationDetailTitle` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailScrollLane.test.tsx` |
| `healthRecords.medicationDose` | none |
| `healthRecords.medicationDoseNotRecorded` | none |
| `healthRecords.medicationForm` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationDetailScreen.test.tsx` |
| `healthRecords.medicationHistory` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailScrollLane.test.tsx` |
| `healthRecords.medicationMonthCollapse` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationCategoryCard.test.tsx` |
| `healthRecords.medicationMonthExcluded` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationCategoryCard.test.tsx` |
| `healthRecords.medicationMonthExpand` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationCategoryCard.test.tsx` |
| `healthRecords.medicationMonthNoTaken` | `apps/mobile/src/healthkit/__tests__/HealthRecordsWorkoutMonthHeartRate.test.tsx` |
| `healthRecords.medicationMonthPeriod` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationCategoryCard.test.tsx` |
| `healthRecords.medicationMonthRowCount` | none |
| `healthRecords.medicationMonthRowLabel` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationCategoryCard.test.tsx` |
| `healthRecords.medicationMonthTaken` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationCategoryCard.test.tsx` |
| `healthRecords.medicationMonthUnverified` | `apps/mobile/src/healthkit/__tests__/HealthRecordsResponsiveDetails.test.tsx` |
| `healthRecords.medicationSource` | `apps/mobile/src/healthkit/__tests__/HealthRecordsFilledSurfaces.test.tsx` |
| `healthRecords.medicationSourceUnavailable` | none |
| `healthRecords.medicationStatus.not_interacted` | none |
| `healthRecords.medicationStatus.not_logged` | `apps/mobile/src/healthkit/__tests__/HealthRecordsFilledSurfaces.test.tsx` |
| `healthRecords.medicationStatus.notification_not_sent` | none |
| `healthRecords.medicationStatus.skipped` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationDetailScreen.test.tsx` |
| `healthRecords.medicationStatus.snoozed` | none |
| `healthRecords.medicationStatus.taken` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationDetailScreen.test.tsx` |
| `healthRecords.medicationStatus.unknown` | none |
| `healthRecords.medicationUnknownName` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailInvalidation.test.tsx` |
| `healthRecords.moreAvailable` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMedicationPaging.test.tsx` |
| `healthRecords.no` | none |
| `healthRecords.openHealthDataSettings` | `apps/mobile/src/healthkit/__tests__/HealthRecordsMonthLibrary.test.tsx` |
| `healthRecords.period.all` | `apps/mobile/src/healthkit/__tests__/HealthRecordDetailRouteActions.test.tsx` |
| `healthRecords.period.month` | `apps/mobile/src/healthkit/__tests__/HealthRecordsProtectedContinuity.test.tsx` |
| `healthRecords.period.six_months` | `apps/mobile/src/healthkit/__tests__/HealthRecordDetailRouteActions.test.tsx` |
| `healthRecords.period.three_months` | `apps/mobile/src/healthkit/__tests__/HealthRecordDetailRouteActions.test.tsx` |
| `healthRecords.period.year` | `apps/mobile/src/healthkit/__tests__/HealthRecordDetailRouteActions.test.tsx` |
| `healthRecords.recordCount` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailScrollLane.test.tsx` |
| `healthRecords.retry` | `apps/mobile/src/healthkit/__tests__/HealthRecordsSharedRetryOwnership.test.tsx` |
| `healthRecords.source.healthApp` | `apps/mobile/src/healthkit/__tests__/HealthRecordsProtectedContinuity.test.tsx` |
| `healthRecords.sourceUnavailable` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailRecordRow.test.tsx` |
| `healthRecords.sourceValueUnavailable` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailRecordRow.test.tsx` |
| `healthRecords.title` | `apps/mobile/src/routes/__tests__/RecordsRecoveryPageHeading.test.tsx` |
| `healthRecords.workout.cardio` | none |
| `healthRecords.workout.cycling` | none |
| `healthRecords.workout.functionalStrength` | none |
| `healthRecords.workout.hiking` | none |
| `healthRecords.workout.interval` | none |
| `healthRecords.workout.minutes` | none |
| `healthRecords.workout.running` | `apps/mobile/src/healthkit/__tests__/WorkoutHeartRateAction.test.tsx` |
| `healthRecords.workout.strength` | none |
| `healthRecords.workout.swimming` | none |
| `healthRecords.workout.walking` | `apps/mobile/src/healthkit/__tests__/HealthRecordsWorkoutScopeReturn.test.tsx` |
| `healthRecords.workout.yoga` | none |
| `healthRecords.workoutHeartRate.associatedSource` | `apps/mobile/src/routes/overview/OverviewHeartFirstLayout.test.tsx` |
| `healthRecords.workoutHeartRate.check` | `apps/mobile/src/healthkit/__tests__/WorkoutHeartRateAction.test.tsx` |
| `healthRecords.workoutHeartRate.failed` | `apps/mobile/src/healthkit/__tests__/WorkoutHeartRateAction.test.tsx` |
| `healthRecords.workoutHeartRate.notAvailable` | `apps/mobile/src/healthkit/__tests__/WorkoutHeartRateAction.test.tsx` |
| `healthRecords.workoutHeartRate.overviewTitle` | `apps/mobile/src/healthkit/__tests__/WorkoutForegroundDerivedInspection.sqlite.test.tsx` |
| `healthRecords.workoutHeartRate.periodEmpty` | `apps/mobile/src/healthkit/__tests__/HealthRecordsWorkoutReadSettlement.test.tsx` |
| `healthRecords.workoutHeartRate.periodUnavailable` | `apps/mobile/src/healthkit/__tests__/WorkoutForegroundDerivedInspection.sqlite.test.tsx` |
| `healthRecords.workoutHeartRate.reading` | `apps/mobile/src/healthkit/__tests__/WorkoutHeartRateAction.test.tsx` |
| `healthRecords.workoutHeartRate.recordsChartUnavailable` | `apps/mobile/src/healthkit/__tests__/WorkoutForegroundDerivedInspection.sqlite.test.tsx` |
| `healthRecords.workoutHeartRate.recordsSource` | `apps/mobile/src/healthkit/__tests__/WorkoutForegroundDerivedInspection.sqlite.test.tsx` |
| `healthRecords.workoutHeartRate.scope` | `apps/mobile/src/healthkit/__tests__/WorkoutHeartRateAction.test.tsx` |
| `healthRecords.workoutHeartRate.summary` | `apps/mobile/src/healthkit/__tests__/WorkoutHeartRateAction.test.tsx` |
| `healthRecords.yes` | none |
| `healthSemantic.approximately` | none |
| `healthSemantic.awake` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `healthSemantic.coreSleep` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `healthSemantic.deepSleep` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `healthSemantic.diastolic` | `apps/mobile/src/routes/overview/OverviewPatternLeave.sqlite.test.tsx` |
| `healthSemantic.heartRate` | `apps/mobile/src/generatedReports/__tests__/savedHealthSummaryArchive.test.tsx` |
| `healthSemantic.hours` | `apps/mobile/src/routes/overview/OverviewMealSleepPattern.sqlite.test.tsx` |
| `healthSemantic.inBed` | none |
| `healthSemantic.minutes` | none |
| `healthSemantic.remSleep` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `healthSemantic.seconds` | none |
| `healthSemantic.steps` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportContent.test.tsx` |
| `healthSemantic.systolic` | `apps/mobile/src/generatedReports/__tests__/SavedPatternContent.sqlite.test.tsx` |
| `healthSemantic.unspecifiedSleep` | none |
| `healthSemantic.weight` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportSourceOpenOwner.test.tsx` |
| `healthkit.bloodPressure.component.diastolic` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailRecordRow.test.tsx` |
| `healthkit.bloodPressure.component.systolic` | `apps/mobile/src/healthkit/__tests__/HealthRecordsDetailRecordRow.test.tsx` |
| `healthkit.commonObservations.bodyMass` | `apps/mobile/src/healthkit/__tests__/HealthRecordsChartAdapter.test.tsx` |
| `healthkit.commonObservations.derivedHeartRateDates` | none |
| `healthkit.commonObservations.derivedHeartRateMean` | none |
| `healthkit.commonObservations.derivedHeartRateSources` | none |
| `healthkit.commonObservations.heartRate` | `apps/mobile/src/healthkit/__tests__/HealthRecordsChartFirst.test.tsx` |
| `healthkit.commonObservations.localOnly` | none |
| `healthkit.commonObservations.restingHeartRate` | `apps/mobile/src/layout/PassiveSurfaceOutline.test.tsx` |
| `healthkit.commonObservations.steps` | `apps/mobile/src/healthkit/__tests__/HealthRecordsChartAdapter.test.tsx` |
| `healthkit.commonObservations.walkingHeartRateAverage` | `apps/mobile/src/routes/overview/OverviewHeartPanelRetryFocus.test.tsx` |
| `healthkit.unifiedImport.activityTitle` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `healthkit.unifiedImport.back` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `healthkit.unifiedImport.calendar` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `healthkit.unifiedImport.calendarLabel` | `apps/mobile/src/healthkit/unifiedImport/__tests__/EventKitImportSectionCurrentConfirmation.test.tsx` |
| `healthkit.unifiedImport.cancel` | `apps/mobile/src/healthkit/unifiedImport/__tests__/DerivedHeartRateSelection.test.tsx` |
| `healthkit.unifiedImport.changeSummary` | `apps/mobile/src/healthkit/unifiedImport/__tests__/DerivedHeartRateSelection.test.tsx` |
| `healthkit.unifiedImport.chooseRecords` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `healthkit.unifiedImport.description` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `healthkit.unifiedImport.eventKitCancelled` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `healthkit.unifiedImport.feature.bloodPressure` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `healthkit.unifiedImport.feature.bodyMass` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `healthkit.unifiedImport.feature.heartRate` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `healthkit.unifiedImport.feature.medications` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `healthkit.unifiedImport.feature.restingHeartRate` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `healthkit.unifiedImport.feature.sleep` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `healthkit.unifiedImport.feature.steps` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `healthkit.unifiedImport.feature.walkingHeartRateAverage` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `healthkit.unifiedImport.feature.workouts` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `healthkit.unifiedImport.featureStatus.cancelled` | none |
| `healthkit.unifiedImport.featureStatus.complete` | `apps/mobile/src/healthkit/unifiedImport/__tests__/DerivedHeartRateSelection.test.tsx` |
| `healthkit.unifiedImport.featureStatus.empty` | none |
| `healthkit.unifiedImport.featureStatus.failed` | none |
| `healthkit.unifiedImport.featureStatus.notRun` | none |
| `healthkit.unifiedImport.featureStatus.notSelected` | none |
| `healthkit.unifiedImport.featureStatus.partial` | none |
| `healthkit.unifiedImport.featureStatus.persisting` | `apps/mobile/src/healthkit/unifiedImport/__tests__/UnifiedImportNavigation.test.tsx` |
| `healthkit.unifiedImport.featureStatus.querying` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportScreenLayout.test.tsx` |
| `healthkit.unifiedImport.featureStatus.ready` | none |
| `healthkit.unifiedImport.featureStatus.unavailable` | none |
| `healthkit.unifiedImport.featureStatus.unsupportedData` | none |
| `healthkit.unifiedImport.featureStatus.unsupportedFeature` | none |
| `healthkit.unifiedImport.featureStatus.unsupportedPlatform` | none |
| `healthkit.unifiedImport.featureStatus.waitingAuthorization` | `apps/mobile/src/healthkit/unifiedImport/__tests__/DerivedHeartRateSelection.test.tsx` |
| `healthkit.unifiedImport.healthApp` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `healthkit.unifiedImport.import` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `healthkit.unifiedImport.localOnly` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `healthkit.unifiedImport.open` | none |
| `healthkit.unifiedImport.phase.authorizingEventKit` | `apps/mobile/src/healthkit/unifiedImport/__tests__/UnifiedImportNavigation.test.tsx` |
| `healthkit.unifiedImport.phase.authorizingHealthKit` | `apps/mobile/src/healthkit/unifiedImport/__tests__/DerivedHeartRateSelection.test.tsx` |
| `healthkit.unifiedImport.phase.cancelled` | none |
| `healthkit.unifiedImport.phase.cancelling` | none |
| `healthkit.unifiedImport.phase.complete` | `apps/mobile/src/healthkit/unifiedImport/__tests__/DerivedHeartRateSelection.test.tsx` |
| `healthkit.unifiedImport.phase.empty` | none |
| `healthkit.unifiedImport.phase.failed` | none |
| `healthkit.unifiedImport.phase.partial` | none |
| `healthkit.unifiedImport.phase.preparingStorage` | none |
| `healthkit.unifiedImport.phase.querying` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportScreenLayout.test.tsx` |
| `healthkit.unifiedImport.phase.queryingEventKit` | none |
| `healthkit.unifiedImport.phase.queued` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `healthkit.unifiedImport.readAuthorization` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `healthkit.unifiedImport.reviewSource` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportScreen.test.tsx` |
| `healthkit.unifiedImport.reviewTitle` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportScreen.test.tsx` |
| `healthkit.unifiedImport.selectHealthRecords` | `apps/mobile/src/healthkit/unifiedImport/__tests__/HealthKitImportRouteActions.test.tsx` |
| `healthkit.unifiedImport.sourceSelectionTitle` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `healthkit.unifiedImport.title` | `apps/mobile/src/routes/__tests__/HealthPageScrollEdges.test.tsx` |
| `historyDisplay.answerMemoryNotSaved` | `apps/mobile/src/aiFeatures/integration/__tests__/rejectedAnswerMemoryOpening.sqlite.test.tsx` |
| `historyDisplay.answerMemoryTitle` | `apps/mobile/src/memory/__tests__/SavedConversationAnswerDetail.test.tsx` |
| `historyDisplay.authoredMemoryNotSaved` | `apps/mobile/src/ragConversation/__tests__/rememberRequestInApp.sqlite.test.tsx` |
| `historyDisplay.conversationMemoryAlreadySaved` | none |
| `historyDisplay.protectedMemoryNotSaved` | none |
| `historyDisplay.refusedConversationMemory` | none |
| `historyDisplay.saveTitle` | `apps/mobile/src/voiceConversation/__tests__/LiveActionConfirmation.sqlite.test.tsx` |
| `historyDisplay.savedConversationMemory` | `apps/mobile/src/aiFeatures/integration/__tests__/conversationAnswerMemory.sqlite.test.tsx` |
| `historyDisplay.yearDate` | none |
| `legacySymptom.active` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.bodySite` | none |
| `legacySymptom.cancel` | none |
| `legacySymptom.categoryRecords` | `apps/mobile/src/healthkit/__tests__/HealthRecordsResponsiveDetails.test.tsx` |
| `legacySymptom.collapse` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.delete` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.deleteLabel` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.deleteNotice` | none |
| `legacySymptom.deleteTitle` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.description` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.error` | `apps/mobile/src/routes/__tests__/RecordsRouteSpacing.test.tsx` |
| `legacySymptom.pending` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.recorded` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.resolved` | none |
| `legacySymptom.resolvedAt` | none |
| `legacySymptom.retry` | `apps/mobile/src/routes/__tests__/RecordsRouteSpacing.test.tsx` |
| `legacySymptom.severity` | none |
| `legacySymptom.show` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.started` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.status` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `legacySymptom.title` | `apps/mobile/src/routes/__tests__/LegacySymptomData.test.tsx` |
| `manualHistory.add` | none |
| `manualHistory.back` | none |
| `manualHistory.date.known` | `apps/mobile/src/memory/__tests__/HistoryMemoryTextIdentity.test.tsx` |
| `manualHistory.date.unknown` | `apps/mobile/src/memory/__tests__/SavedMemoryGestureState.test.tsx` |
| `manualHistory.detail.cancelDelete` | `apps/mobile/src/memory/__tests__/HistoryMemoryDeletionAuthority.sqlite.test.tsx` |
| `manualHistory.detail.close` | none |
| `manualHistory.detail.confirmDelete` | `apps/mobile/src/memory/__tests__/HistoryMemoryDeletionAuthority.sqlite.test.tsx` |
| `manualHistory.detail.confirmDeleteAction` | `apps/mobile/src/memory/__tests__/HistoryMemoryDeletionAuthority.sqlite.test.tsx` |
| `manualHistory.detail.correct` | `apps/mobile/src/memory/__tests__/HistoryMemoryDetailForeground.sqlite.test.tsx` |
| `manualHistory.detail.correctionHistory` | `apps/mobile/src/memory/__tests__/HistoryMemoryVersions.test.tsx` |
| `manualHistory.detail.correctionNote` | `apps/mobile/src/memory/__tests__/HistoryMemoryCorrectionForm.test.tsx` |
| `manualHistory.detail.currentVersion` | `apps/mobile/src/memory/__tests__/HistoryMemoryVersions.test.tsx` |
| `manualHistory.detail.delete` | `apps/mobile/src/memory/__tests__/HistoryMemoryDetailForeground.sqlite.test.tsx` |
| `manualHistory.detail.earlierVersion` | `apps/mobile/src/memory/__tests__/HistoryMemoryVersions.test.tsx` |
| `manualHistory.detail.recordedAt` | `apps/mobile/src/memory/__tests__/HistoryMemoryVersions.test.tsx` |
| `manualHistory.detail.title` | none |
| `manualHistory.details` | none |
| `manualHistory.empty` | none |
| `manualHistory.error.correctedHistory` | none |
| `manualHistory.error.delete` | `apps/mobile/src/memory/__tests__/HistoryMemoryDeletionAuthority.sqlite.test.tsx` |
| `manualHistory.error.history` | `apps/mobile/src/memory/__tests__/RecentManualHistoryHeldLineage.sqlite.test.tsx` |
| `manualHistory.error.load` | none |
| `manualHistory.error.open` | none |
| `manualHistory.error.save` | `apps/mobile/src/memory/__tests__/HistoryMemoryCorrectionForm.test.tsx` |
| `manualHistory.form.calendarMonth` | none |
| `manualHistory.form.chooseDate` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.close` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.correctTitle` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.correctionNoteLabel` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.correctionNotePlaceholder` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.dateLabel` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `manualHistory.form.datePickerError` | none |
| `manualHistory.form.datePlaceholder` | none |
| `manualHistory.form.dateUnknownSelected` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.detailsLabel` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.detailsPlaceholder` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.enterKnownDate` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.kind` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.markDateUnknown` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `manualHistory.form.newTitle` | `apps/mobile/src/layout/__tests__/PillTextInputSurfaceVerification.test.tsx` |
| `manualHistory.form.nextMonth` | none |
| `manualHistory.form.previousMonth` | none |
| `manualHistory.form.required` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.save` | `apps/mobile/src/layout/__tests__/PillTextInputSurfaceVerification.test.tsx` |
| `manualHistory.form.saveCorrection` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.saving` | `apps/mobile/src/layout/__tests__/ClinicalTextInputContract.test.tsx` |
| `manualHistory.form.titleLabel` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.titlePlaceholder` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.validation.date` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.form.validation.required` | `apps/mobile/src/manualHistory/__tests__/ManualHistoryForm.test.tsx` |
| `manualHistory.kind.diagnosis_history` | `apps/mobile/src/layout/__tests__/FilledSelectionGeometry.test.tsx` |
| `manualHistory.kind.medication_context` | `apps/mobile/src/layout/__tests__/FilledSelectionGeometry.test.tsx` |
| `manualHistory.kind.note` | `apps/mobile/src/layout/__tests__/FilledSelectionGeometry.test.tsx` |
| `manualHistory.kind.procedure` | `apps/mobile/src/layout/__tests__/FilledSelectionGeometry.test.tsx` |
| `manualHistory.loading` | none |
| `manualHistory.notice.corrected` | none |
| `manualHistory.notice.deleted` | `apps/mobile/src/memory/__tests__/HistoryMemoryDeletionAuthority.sqlite.test.tsx` |
| `manualHistory.notice.saved` | none |
| `manualHistory.provenance` | `apps/mobile/src/memory/__tests__/RecentManualHistoryHeldLineage.sqlite.test.tsx` |
| `manualHistory.retry` | none |
| `manualHistory.review.needs_review` | `apps/mobile/src/memory/__tests__/SavedMemoryOriginalLabels.test.tsx` |
| `manualHistory.review.reviewed` | none |
| `manualHistory.review.unreviewed` | `apps/mobile/src/memory/__tests__/SavedMemoryGestureState.test.tsx` |
| `manualHistory.status` | `apps/mobile/src/memory/__tests__/SavedMemoryGestureState.test.tsx` |
| `manualHistory.subtitle` | none |
| `manualHistory.title` | none |
| `medicalAppointments.actions.calendarSettings` | `apps/mobile/src/medicalAppointments/__tests__/CalendarRecheckFailureScreen.test.tsx` |
| `medicalAppointments.actions.chooseProvider` | none |
| `medicalAppointments.actions.classify` | none |
| `medicalAppointments.actions.loadCalendar` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentRouteActions.test.tsx` |
| `medicalAppointments.actions.manual` | none |
| `medicalAppointments.actions.reloadCalendar` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReloadAfterChangeScreen.test.tsx` |
| `medicalAppointments.actions.save` | none |
| `medicalAppointments.actions.saving` | none |
| `medicalAppointments.backToResults` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationResultScrollEdge.test.tsx` |
| `medicalAppointments.checkingPriorResults` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReclassificationSourceWindowScreen.test.tsx` |
| `medicalAppointments.chooseClassifier` | none |
| `medicalAppointments.classification.medical` | none |
| `medicalAppointments.classification.non_medical` | none |
| `medicalAppointments.classification.uncertain` | none |
| `medicalAppointments.closeReader` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderFrame.test.tsx` |
| `medicalAppointments.confirmClassification` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentRouteActions.test.tsx` |
| `medicalAppointments.coverage` | `apps/mobile/src/medicalAppointments/__tests__/CalendarUnwitnessedRerunProof.test.tsx` |
| `medicalAppointments.coverageComplete` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `medicalAppointments.description` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentRouteActions.test.tsx` |
| `medicalAppointments.detailCategory` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `medicalAppointments.detailDateTime` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationLayout.test.tsx` |
| `medicalAppointments.detailTitle` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationLayout.test.tsx` |
| `medicalAppointments.expandReader` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderFrame.test.tsx` |
| `medicalAppointments.failure.budget` | none |
| `medicalAppointments.failure.changed` | none |
| `medicalAppointments.failure.citations` | none |
| `medicalAppointments.failure.configuration` | none |
| `medicalAppointments.failure.consent` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationScreen.test.tsx` |
| `medicalAppointments.failure.fields` | none |
| `medicalAppointments.failure.identity` | none |
| `medicalAppointments.failure.incompleteResponse` | none |
| `medicalAppointments.failure.input` | none |
| `medicalAppointments.failure.itemCount` | none |
| `medicalAppointments.failure.malformedResponse` | none |
| `medicalAppointments.failure.provider` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReclassificationReuseScreen.test.tsx` |
| `medicalAppointments.failure.response` | none |
| `medicalAppointments.failure.summary` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReclassificationReuseScreen.test.tsx` |
| `medicalAppointments.failure.validation` | none |
| `medicalAppointments.incompleteCalendar` | `apps/mobile/__tests__/AppMedicalAppointmentNavigation.test.tsx` |
| `medicalAppointments.inferenceDisclosure.account` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.allow` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.attachmentUnavailable` | none |
| `medicalAppointments.inferenceDisclosure.blockedAttachment` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.calendar` | none |
| `medicalAppointments.inferenceDisclosure.calendarPurpose` | none |
| `medicalAppointments.inferenceDisclosure.cancel` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `medicalAppointments.inferenceDisclosure.changes` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.clear` | `apps/mobile/src/agent/execution/__tests__/InferenceConsentSettings.test.tsx` |
| `medicalAppointments.inferenceDisclosure.clearCancelAction` | `apps/mobile/src/providers/selection/__tests__/UnifiedConsentSettingsPage.sqlite.test.tsx` |
| `medicalAppointments.inferenceDisclosure.clearConfirmAction` | `apps/mobile/src/agent/execution/__tests__/InferenceConsentSettings.test.tsx` |
| `medicalAppointments.inferenceDisclosure.clearConfirmationBody` | none |
| `medicalAppointments.inferenceDisclosure.clearConfirmationTitle` | none |
| `medicalAppointments.inferenceDisclosure.clearFailed` | `apps/mobile/src/agent/execution/__tests__/InferenceConsentSettings.test.tsx` |
| `medicalAppointments.inferenceDisclosure.cleared` | `apps/mobile/src/agent/execution/__tests__/InferenceConsentSettings.test.tsx` |
| `medicalAppointments.inferenceDisclosure.clearing` | `apps/mobile/src/agent/execution/__tests__/InferenceConsentSettings.test.tsx` |
| `medicalAppointments.inferenceDisclosure.conversation` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.expand` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.forCalendar` | none |
| `medicalAppointments.inferenceDisclosure.forConversation` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.forHypotheses` | none |
| `medicalAppointments.inferenceDisclosure.forSearch` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.forSummary` | none |
| `medicalAppointments.inferenceDisclosure.forVisit` | none |
| `medicalAppointments.inferenceDisclosure.forWebSearch` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.generatedArtifacts` | none |
| `medicalAppointments.inferenceDisclosure.healthRecords` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheetLayout.test.tsx` |
| `medicalAppointments.inferenceDisclosure.information` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `medicalAppointments.inferenceDisclosure.literature` | none |
| `medicalAppointments.inferenceDisclosure.mealRecords` | none |
| `medicalAppointments.inferenceDisclosure.memory` | none |
| `medicalAppointments.inferenceDisclosure.model` | `apps/mobile/src/memory/__tests__/savedMemoryTexts.test.tsx` |
| `medicalAppointments.inferenceDisclosure.oneTime` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.previewUnavailable` | none |
| `medicalAppointments.inferenceDisclosure.privacyBoundary` | none |
| `medicalAppointments.inferenceDisclosure.recipient` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `medicalAppointments.inferenceDisclosure.records` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.remember` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.responseFormat` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.reviewHint` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.role.assistant` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.role.system` | none |
| `medicalAppointments.inferenceDisclosure.role.tool` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.role.user` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.searchTerms` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.selectedModel` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `medicalAppointments.inferenceDisclosure.sentMessages` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.service` | none |
| `medicalAppointments.inferenceDisclosure.settings` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.settingsAgree` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `medicalAppointments.inferenceDisclosure.settingsHint` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.subtitle` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.title` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `medicalAppointments.inferenceDisclosure.toolCalls` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.tools` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.inferenceDisclosure.unavailable` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `medicalAppointments.inferenceDisclosure.visit` | none |
| `medicalAppointments.inferenceDisclosure.webResults` | none |
| `medicalAppointments.inferenceDisclosure.webSearchTerms` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheet.test.tsx` |
| `medicalAppointments.labels.high` | none |
| `medicalAppointments.labels.low` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationLayout.test.tsx` |
| `medicalAppointments.labels.medical` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `medicalAppointments.labels.medium` | none |
| `medicalAppointments.labels.nonMedical` | none |
| `medicalAppointments.labels.uncertain` | none |
| `medicalAppointments.localNotice` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReclassificationSourceWindowScreen.test.tsx` |
| `medicalAppointments.nextResult` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationTextPagination.test.tsx` |
| `medicalAppointments.openResultDetails` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationResultScrollEdge.test.tsx` |
| `medicalAppointments.previousResult` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationTextPagination.test.tsx` |
| `medicalAppointments.progress` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationProgressRing.test.tsx` |
| `medicalAppointments.queryLimit` | none |
| `medicalAppointments.readerShort` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationReaderFrame.test.tsx` |
| `medicalAppointments.readerTooSmall` | none |
| `medicalAppointments.reason` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationRouteLayout.test.tsx` |
| `medicalAppointments.reminder.openTitle` | `apps/mobile/src/appointmentReminders/__tests__/reminderAppIntegration.test.tsx` |
| `medicalAppointments.reminder.stale` | none |
| `medicalAppointments.reminder.unavailable` | none |
| `medicalAppointments.remoteNotice` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentRouteActions.test.tsx` |
| `medicalAppointments.restartShort` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationCircleSlide.test.tsx` |
| `medicalAppointments.resultNotice` | none |
| `medicalAppointments.resultPosition` | none |
| `medicalAppointments.resultStatus` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationResultScrolling.test.tsx` |
| `medicalAppointments.reusedResults` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReminderRepositoryReuseScreen.test.tsx` |
| `medicalAppointments.reviewResults` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationResultScrollEdge.test.tsx` |
| `medicalAppointments.savingResults` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationStages.test.tsx` |
| `medicalAppointments.startAgain` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationCircleSlide.test.tsx` |
| `medicalAppointments.startShort` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationCircleSlide.test.tsx` |
| `medicalAppointments.status.calendarChanged` | `apps/mobile/src/medicalAppointments/__tests__/CalendarRecheckFailureScreen.test.tsx` |
| `medicalAppointments.status.calendarChangedReload` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReloadAfterChangeScreen.test.tsx` |
| `medicalAppointments.status.calendarRecheckFailed` | `apps/mobile/src/medicalAppointments/__tests__/CalendarRecheckFailureScreen.test.tsx` |
| `medicalAppointments.status.calendarSyncError` | `apps/mobile/src/medicalAppointments/__tests__/CalendarRetiredRunReloadScreen.test.tsx` |
| `medicalAppointments.status.calendarSyncing` | none |
| `medicalAppointments.status.classifying` | none |
| `medicalAppointments.status.emptyCoverage` | none |
| `medicalAppointments.status.imported` | `apps/mobile/src/medicalAppointments/__tests__/ClassificationStages.test.tsx` |
| `medicalAppointments.status.loading` | none |
| `medicalAppointments.status.manualReview` | none |
| `medicalAppointments.status.noCandidates` | none |
| `medicalAppointments.status.noMedical` | `apps/mobile/src/medicalAppointments/__tests__/CalendarReclassificationSourceWindowScreen.test.tsx` |
| `medicalAppointments.status.noProvider` | none |
| `medicalAppointments.status.notClassified` | none |
| `medicalAppointments.status.permissionUnavailable` | `apps/mobile/src/medicalAppointments/__tests__/CalendarRecheckFailureScreen.test.tsx` |
| `medicalAppointments.status.preserved` | `apps/mobile/src/medicalAppointments/__tests__/CalendarUnchangedOutcomeScreen.test.tsx` |
| `medicalAppointments.status.providerResolving` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentRouteAdaptiveLayout.test.tsx` |
| `medicalAppointments.status.providerUnavailable` | `apps/mobile/__tests__/AppMedicalAppointmentNavigation.test.tsx` |
| `medicalAppointments.status.saveError` | none |
| `medicalAppointments.status.saved` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationScreen.regressions.test.tsx` |
| `medicalAppointments.status.stale` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationScreen.lifecycle.test.tsx` |
| `medicalAppointments.status.unchanged` | `apps/mobile/src/medicalAppointments/__tests__/CalendarUnchangedOutcomeScreen.test.tsx` |
| `medicalAppointments.title` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentRouteAdaptiveLayout.test.tsx` |
| `medicalAppointments.uncertainty` | `apps/mobile/src/medicalAppointments/__tests__/MedicalAppointmentClassificationLayout.test.tsx` |
| `medicalAppointments.unclassified` | none |
| `medicalAppointments.unresolvedIdentity` | `apps/mobile/src/medicalAppointments/__tests__/CalendarUnwitnessedRerunProof.test.tsx` |
| `medicalDocument.citation.examDate` | `apps/mobile/src/aiFeatures/integration/__tests__/medicalDocumentSourceRender.sqlite.test.tsx` |
| `medicalDocument.citation.examDateUnknown` | `apps/mobile/src/aiFeatures/integration/__tests__/medicalDocumentSourceRender.sqlite.test.tsx` |
| `medicalDocument.citation.page` | none |
| `medicalDocument.citation.pageRangeSpoken` | `apps/mobile/src/aiFeatures/integration/__tests__/medicalDocumentSourceRender.sqlite.test.tsx` |
| `medicalDocument.delete.action` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentDeleteAction.test.tsx` |
| `medicalDocument.delete.busy` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentDeleteAction.test.tsx` |
| `medicalDocument.delete.cancel` | `apps/mobile/src/routes/__tests__/RecordsPushedDocumentBack.test.tsx` |
| `medicalDocument.delete.cleanup` | none |
| `medicalDocument.delete.confirm` | none |
| `medicalDocument.delete.delete` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentDeleteAction.test.tsx` |
| `medicalDocument.delete.description` | none |
| `medicalDocument.delete.done` | none |
| `medicalDocument.delete.failed` | `apps/mobile/src/routes/__tests__/RecentStoppedDeletion.test.tsx` |
| `medicalDocument.error.cleanupFailed` | none |
| `medicalDocument.error.duplicateRecoveryFailed` | none |
| `medicalDocument.error.emptyDocument` | none |
| `medicalDocument.error.fileProtectionUnavailable` | none |
| `medicalDocument.error.importFailed` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentReview.test.tsx` |
| `medicalDocument.error.pdfPagesUnreadable` | none |
| `medicalDocument.error.saveFailed` | none |
| `medicalDocument.error.staleDocument` | none |
| `medicalDocument.error.unsupportedDocument` | none |
| `medicalDocument.error.unsupportedTextEncoding` | none |
| `medicalDocument.examDate.choose` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `medicalDocument.examDate.clear` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentExamDateControl.sqlite.test.tsx` |
| `medicalDocument.examDate.cleared` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentExamDateControl.sqlite.test.tsx` |
| `medicalDocument.examDate.hint` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `medicalDocument.examDate.label` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `medicalDocument.examDate.newReportDocument` | `apps/mobile/src/routes/overview/OverviewPossibilityNewDocument.sqlite.test.tsx` |
| `medicalDocument.examDate.pickerFailed` | none |
| `medicalDocument.examDate.saveFailed` | none |
| `medicalDocument.examDate.saved` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentExamDateControl.sqlite.test.tsx` |
| `medicalDocument.examDate.savedUnconfirmed` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentExamDateControl.sqlite.test.tsx` |
| `medicalDocument.examDate.saving` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `medicalDocument.examDate.unknown` | `apps/mobile/src/dateSelection/__tests__/DateSelectionRecordCallers.test.tsx` |
| `medicalDocument.import.opening` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentRouteActions.test.tsx` |
| `medicalDocument.import.photos` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `medicalDocument.import.photosOpening` | `apps/mobile/src/routes/__tests__/RecordsRouteMedicalDocumentImport.test.tsx` |
| `medicalDocument.import.photosSummary` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `medicalDocument.import.summary` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentRouteActions.test.tsx` |
| `medicalDocument.import.title` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentRouteActions.test.tsx` |
| `medicalDocument.notice.document` | none |
| `medicalDocument.notice.more` | none |
| `medicalDocument.notice.notRead` | `apps/mobile/src/aiFeatures/integration/__tests__/OverviewPossibilityManyDocuments.sqlite.test.tsx` |
| `medicalDocument.notice.notSaved` | `apps/mobile/src/routes/overview/OverviewPossibilityRemoval.sqlite.test.tsx` |
| `medicalDocument.notice.outsidePeriod` | none |
| `medicalDocument.notice.partiallyRead` | `apps/mobile/src/aiFeatures/integration/__tests__/OverviewPossibilityManyDocuments.sqlite.test.tsx` |
| `medicalDocument.originalFile.open` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentThumbnailHost.test.tsx` |
| `medicalDocument.originalFile.unavailable` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentThumbnailHost.test.tsx` |
| `medicalDocument.originalFile.unsupported` | `apps/mobile/src/routes/__tests__/IndexedRecentDocumentOwner.sqlite.test.tsx` |
| `medicalDocument.review.cancel` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentReviewHeading.test.tsx` |
| `medicalDocument.review.content` | `apps/mobile/src/navigation/__tests__/TopActionTitleRoom.test.tsx` |
| `medicalDocument.review.description` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentReviewHeading.test.tsx` |
| `medicalDocument.review.duplicate` | none |
| `medicalDocument.review.originalPhoto` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentActionRecovery.test.tsx` |
| `medicalDocument.review.page` | none |
| `medicalDocument.review.photoReselect` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentActionRecovery.test.tsx` |
| `medicalDocument.review.save` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentReviewHeading.test.tsx` |
| `medicalDocument.review.saved` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentReview.test.tsx` |
| `medicalDocument.review.saving` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentRouteActions.test.tsx` |
| `medicalDocument.review.title` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentReviewHeading.test.tsx` |
| `medicalDocument.source.back` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentSourceView.test.tsx` |
| `medicalDocument.source.documentRange` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentSourceView.test.tsx` |
| `medicalDocument.source.empty` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentSourceView.test.tsx` |
| `medicalDocument.source.emptyList` | `apps/mobile/src/routes/__tests__/MedicalDocumentDeleteDuringTranscript.sqlite.test.tsx` |
| `medicalDocument.source.importedAt` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentLargeTextCatalog.test.tsx` |
| `medicalDocument.source.importedLibraryTitle` | `apps/mobile/src/routes/__tests__/ImportedMedicalDocumentGrid.test.tsx` |
| `medicalDocument.source.libraryTitle` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentLargeTextCatalog.test.tsx` |
| `medicalDocument.source.loadError` | `apps/mobile/src/routes/__tests__/MedicalDocumentDetailRefresh.test.tsx` |
| `medicalDocument.source.loading` | `apps/mobile/src/routes/__tests__/MedicalDocumentDetailRefresh.test.tsx` |
| `medicalDocument.source.noLocator` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentSourceView.test.tsx` |
| `medicalDocument.source.notFound` | `apps/mobile/src/routes/__tests__/MedicalDocumentDetailRefresh.test.tsx` |
| `medicalDocument.source.opening` | `apps/mobile/src/routes/__tests__/RecordsRouteSharedBack.test.tsx` |
| `medicalDocument.source.original.accessibilityLabel` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `medicalDocument.source.original.closeFullScreen` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentPhotoFullScreen.test.tsx` |
| `medicalDocument.source.original.corrupt` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `medicalDocument.source.original.loading` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `medicalDocument.source.original.missing` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `medicalDocument.source.original.openFullScreen` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `medicalDocument.source.original.retry` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `medicalDocument.source.original.title` | none |
| `medicalDocument.source.original.unavailable` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `medicalDocument.source.original.unsupported` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentOriginalPhoto.test.tsx` |
| `medicalDocument.source.original.zoomIn` | none |
| `medicalDocument.source.original.zoomOut` | none |
| `medicalDocument.source.original.zoomReset` | none |
| `medicalDocument.source.page` | none |
| `medicalDocument.source.status.needsReview` | none |
| `medicalDocument.source.status.reviewed` | none |
| `medicalDocument.source.status.unreviewed` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentSourceView.test.tsx` |
| `medicalDocument.source.textRange` | `apps/mobile/src/medicalDocuments/__tests__/MedicalDocumentSourceView.test.tsx` |
| `medicalDocument.source.untitled` | none |
| `modelSettings.accessError` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsPanel.test.tsx` |
| `modelSettings.accountChanged` | none |
| `modelSettings.accountReadFailed` | `apps/mobile/src/providers/selection/__tests__/ModelSelectionTabs.test.tsx` |
| `modelSettings.apiCatalogFailed` | `apps/mobile/src/providers/selection/__tests__/NoProviderLogoCallSites.test.tsx` |
| `modelSettings.apiCatalogReconnect` | `apps/mobile/src/providers/selection/__tests__/NoProviderLogoCallSites.test.tsx` |
| `modelSettings.apiCatalogSavedUnavailable` | `apps/mobile/src/providers/apiKey/__tests__/apiKeyCalendarSavedChoice.test.tsx` |
| `modelSettings.apiPrivacy` | none |
| `modelSettings.apiUsageCost` | `apps/mobile/src/calendarModelSettings/__tests__/calendarSettingsOwner.test.tsx` |
| `modelSettings.applePccChoice` | `apps/mobile/src/routes/__tests__/SettingsVoiceReopen.sqlite.test.tsx` |
| `modelSettings.appleVoice` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsApiKeyProviders.test.tsx` |
| `modelSettings.appleVoiceDescription` | none |
| `modelSettings.calendarOnly` | `apps/mobile/src/calendarModelSettings/__tests__/calendarCatalogReturn.test.tsx` |
| `modelSettings.calendarPurpose` | `apps/mobile/src/calendarModelSettings/__tests__/calendarCatalogReturn.test.tsx` |
| `modelSettings.calendarTab` | `apps/mobile/src/routes/__tests__/SettingsAccountsRouteLayoutOwner.test.tsx` |
| `modelSettings.calendarUnselected` | none |
| `modelSettings.cancel` | `apps/mobile/src/providers/selection/__tests__/SettingsAccountsPanels.test.tsx` |
| `modelSettings.canonicalLiveHealth` | none |
| `modelSettings.canonicalLiveHealthConsentNotice` | none |
| `modelSettings.canonicalLiveHealthConsentScope` | none |
| `modelSettings.canonicalLiveHealthConsentTitle` | none |
| `modelSettings.canonicalLiveHealthOff` | none |
| `modelSettings.canonicalLiveHealthOn` | none |
| `modelSettings.canonicalLiveHealthSaveError` | none |
| `modelSettings.chatgptAccount` | `apps/mobile/src/providers/selection/__tests__/ProviderCatalogAccount.test.tsx` |
| `modelSettings.checkingAccount` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsApiKeyProviders.test.tsx` |
| `modelSettings.confirmLanguage` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionRouteActions.test.tsx` |
| `modelSettings.confirmVoice` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsApiKeyProviders.test.tsx` |
| `modelSettings.consentAnalysisPhotos` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentSingleTap.test.tsx` |
| `modelSettings.consentCalendarData` | none |
| `modelSettings.consentContinuing` | `apps/mobile/src/providers/selection/__tests__/PrivateCloudComputeDisclosure.test.tsx` |
| `modelSettings.consentConversationData` | `apps/mobile/src/providers/selection/__tests__/PrivateCloudComputeDisclosure.test.tsx` |
| `modelSettings.consentDailySummaryData` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `modelSettings.consentDayPhotos` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureOpenRows.test.tsx` |
| `modelSettings.consentJointCalendar` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheetLayout.test.tsx` |
| `modelSettings.consentJointCalendarTitle` | `apps/mobile/src/agent/execution/__tests__/calendarRowTarget.test.tsx` |
| `modelSettings.consentJointCalendarWebTitle` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheetLayout.test.tsx` |
| `modelSettings.consentJointConversationMedicalTitle` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentSingleTap.test.tsx` |
| `modelSettings.consentJointConversationWebTitle` | none |
| `modelSettings.consentJointMedical` | `apps/mobile/__tests__/LiteratureSettingsProbe.test.tsx` |
| `modelSettings.consentJointWeb` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureSheetLayout.test.tsx` |
| `modelSettings.consentMealMenuPhotos` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureOpenRows.test.tsx` |
| `modelSettings.consentMealPhotosAction` | `apps/mobile/src/diet/__tests__/mealPhotoSavedConsent.sqlite.test.tsx` |
| `modelSettings.consentMealRecords` | `apps/mobile/src/providers/selection/__tests__/MealRecordsSettingsConsent.sqlite.test.tsx` |
| `modelSettings.consentMealRecordsBesidePhotos` | `apps/mobile/src/agent/execution/__tests__/InferenceDisclosureOpenRows.test.tsx` |
| `modelSettings.consentMealRecordsTitle` | `apps/mobile/src/routes/__tests__/SettingsDietRecordSharingSection.test.tsx` |
| `modelSettings.consentMedical` | `apps/mobile/src/agent/execution/__tests__/SettingsSearchConsentChoices.test.tsx` |
| `modelSettings.consentMedicalTitle` | `apps/mobile/__tests__/LiteratureSettingsProbe.test.tsx` |
| `modelSettings.consentRecipient` | `apps/mobile/src/providers/selection/__tests__/PrivateCloudComputeDisclosure.test.tsx` |
| `modelSettings.consentVoiceData` | none |
| `modelSettings.consentWeb` | `apps/mobile/src/agent/execution/__tests__/SettingsSearchConsentChoices.test.tsx` |
| `modelSettings.currentSelection` | none |
| `modelSettings.dailySummaryUpgradeApprove` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `modelSettings.dailySummaryUpgradeDecline` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `modelSettings.dailySummaryUpgradeNote` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `modelSettings.dailySummaryUpgradeTitle` | `apps/mobile/src/agent/execution/__tests__/dailyReportScopeUpgrade.sqlite.test.tsx` |
| `modelSettings.decisionsNotice` | none |
| `modelSettings.decisionsUnavailable` | none |
| `modelSettings.disconnectApi` | none |
| `modelSettings.featureCalendar` | `apps/mobile/src/routes/__tests__/SettingsChatGPTRefreshAuth.test.tsx` |
| `modelSettings.featureConversation` | `apps/mobile/src/routes/__tests__/SettingsChatGPTRefreshAuth.test.tsx` |
| `modelSettings.featureDiet` | `apps/mobile/src/routes/__tests__/SettingsChatGPTRefreshAuth.test.tsx` |
| `modelSettings.featureMenu` | `apps/mobile/src/routes/__tests__/SettingsChatGPTRefreshAuth.test.tsx` |
| `modelSettings.featureModel` | `apps/mobile/src/diet/__tests__/mealPhotoEarlierGrants.sqlite.test.tsx` |
| `modelSettings.featureNotSelected` | `apps/mobile/src/diet/__tests__/mealPhotoEarlierGrants.sqlite.test.tsx` |
| `modelSettings.featureProvider` | `apps/mobile/src/diet/__tests__/mealPhotoEarlierGrants.sqlite.test.tsx` |
| `modelSettings.featureVoice` | `apps/mobile/src/routes/__tests__/SettingsChatGPTRefreshAuth.test.tsx` |
| `modelSettings.languagePrompt` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionAdaptiveLayout.test.tsx` |
| `modelSettings.languageTab` | `apps/mobile/src/routes/__tests__/SettingsAccountsRouteLayoutOwner.test.tsx` |
| `modelSettings.languageTitle` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionAdaptiveLayout.test.tsx` |
| `modelSettings.listPrivacy` | none |
| `modelSettings.liveConversationAudioTransmission` | `apps/mobile/src/agent/execution/__tests__/callRowTargets.test.tsx` |
| `modelSettings.liveConversationToolsTransmission` | none |
| `modelSettings.liveResponsesCatalogEmpty` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsCredentialRevision.test.tsx` |
| `modelSettings.liveResponsesConsentNotice` | `apps/mobile/src/agent/execution/__tests__/callRowTargets.test.tsx` |
| `modelSettings.liveResponsesConsentTitle` | `apps/mobile/src/agent/execution/__tests__/callRowTargets.test.tsx` |
| `modelSettings.liveResponsesDescription` | none |
| `modelSettings.liveResponsesSelectVoice` | none |
| `modelSettings.liveResponsesTitle` | `apps/mobile/src/voiceSettings/__tests__/OpenAiVoicePairForm.test.tsx` |
| `modelSettings.liveResponsesUnavailable` | `apps/mobile/src/voiceSettings/__tests__/LiveToolsConsentOwnerRetirement.test.tsx` |
| `modelSettings.liveToolsConsentRequired` | `apps/mobile/src/voiceSettings/__tests__/LiveToolsConsentRequired.sqlite.test.tsx` |
| `modelSettings.liveToolsConsentRequiredLabel` | `apps/mobile/src/voiceSettings/__tests__/LiveToolsConsentRequired.sqlite.test.tsx` |
| `modelSettings.liveToolsReviewAction` | `apps/mobile/src/voiceSettings/__tests__/LiveToolsConsentOwnerRetirement.test.tsx` |
| `modelSettings.liveToolsReviewHint` | `apps/mobile/src/voiceSettings/__tests__/LiveToolsConsentOwnerRetirement.test.tsx` |
| `modelSettings.liveToolsReviewRefreshRequired` | `apps/mobile/src/routes/__tests__/SettingsCommittedVoiceLegacyFilter.sqlite.test.tsx` |
| `modelSettings.liveVoiceConsentNotice` | `apps/mobile/src/voiceSettings/__tests__/LiveConversationToolsSettings.sqlite.test.tsx` |
| `modelSettings.liveVoiceConsentRequired` | `apps/mobile/src/voiceSettings/__tests__/RestoredVoiceConsentPresentation.sqlite.test.tsx` |
| `modelSettings.liveVoiceConsentRequiredLabel` | `apps/mobile/src/voiceSettings/__tests__/RestoredVoiceConsentPresentation.sqlite.test.tsx` |
| `modelSettings.liveVoiceConsentScope` | `apps/mobile/src/voiceSettings/__tests__/LiveConversationToolsSettings.sqlite.test.tsx` |
| `modelSettings.liveVoiceConsentTitle` | `apps/mobile/src/voiceSettings/__tests__/LiveConversationToolsSettings.sqlite.test.tsx` |
| `modelSettings.liveVoiceConsentUnavailable` | `apps/mobile/src/voiceSettings/__tests__/LiveToolsConsentOwnerRetirement.test.tsx` |
| `modelSettings.liveVoiceDefaultVoice` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceLanguage` | `apps/mobile/src/voiceSettings/__tests__/FeatureVoicePreferenceFallback.test.tsx` |
| `modelSettings.liveVoiceLanguageAutomatic` | none |
| `modelSettings.liveVoiceLanguageEnglish` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceLanguageFrench` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceLanguageGerman` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceLanguageHindi` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceLanguageJapanese` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceLanguageKorean` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceLanguagePortuguese` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceLegacyAction` | none |
| `modelSettings.liveVoiceLegacyCurrent` | none |
| `modelSettings.liveVoiceLegacyTitle` | none |
| `modelSettings.liveVoiceModelTab` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsOpenAiTabs.test.tsx` |
| `modelSettings.liveVoiceName` | `apps/mobile/src/voiceSettings/__tests__/FeatureVoicePreferenceFallback.test.tsx` |
| `modelSettings.liveVoiceNoeul` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoicePreferenceLoading` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoicePreferenceSaveFailed` | none |
| `modelSettings.liveVoicePreferenceUnavailable` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsCredentialRevision.test.tsx` |
| `modelSettings.liveVoiceQuartz` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceSavedLabel` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.liveVoiceUnavailableNoFallback` | none |
| `modelSettings.liveVoiceUnselected` | `apps/mobile/src/voiceSettings/__tests__/LiveVoicePreferencesPanel.test.tsx` |
| `modelSettings.loadingModels` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsCredentialRevision.test.tsx` |
| `modelSettings.localProcessing` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeySelectionChoices.test.tsx` |
| `modelSettings.localVoiceNotice` | none |
| `modelSettings.logout` | `apps/mobile/src/providers/selection/__tests__/AccountConnectionActions.test.tsx` |
| `modelSettings.logoutConfirmation` | none |
| `modelSettings.manageAccount` | none |
| `modelSettings.modelListNotice` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsCredentialRevision.test.tsx` |
| `modelSettings.modelLoadFailed` | `apps/mobile/src/calendarModelSettings/__tests__/calendarCatalogReturn.test.tsx` |
| `modelSettings.modelNameUnknown` | `apps/mobile/src/voiceSettings/__tests__/OpenAiVoiceToolOptions.test.tsx` |
| `modelSettings.networkError` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsCredentialRevision.test.tsx` |
| `modelSettings.noDecisionModels` | none |
| `modelSettings.noSupportedVoice` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsPanel.test.tsx` |
| `modelSettings.photoSupported` | `apps/mobile/src/providers/apiKey/__tests__/apiKeyCalendarSavedChoice.test.tsx` |
| `modelSettings.rateLimitError` | none |
| `modelSettings.realtimeDescription` | none |
| `modelSettings.refreshAccountModels` | none |
| `modelSettings.refreshModels` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyAccountCard.test.tsx` |
| `modelSettings.refreshProviderModels` | `apps/mobile/src/calendarModelSettings/__tests__/CalendarCatalogDisconnectedFamilies.test.tsx` |
| `modelSettings.refreshVoice` | `apps/mobile/src/providers/selection/__tests__/CatalogAccountAlignment.test.tsx` |
| `modelSettings.registerApiKey` | `apps/mobile/src/providers/selection/__tests__/ModelSelectionTabMeasurements.test.tsx` |
| `modelSettings.saveToolModel` | none |
| `modelSettings.saveWithoutNewSearchConsent` | `apps/mobile/src/providers/selection/__tests__/InactiveSearchAuthorityReview.test.tsx` |
| `modelSettings.savedModelUnavailable` | none |
| `modelSettings.searchConsentLoading` | `apps/mobile/src/providers/selection/__tests__/InactiveSearchAuthorityReview.test.tsx` |
| `modelSettings.searchConsentUnavailable` | none |
| `modelSettings.selectedAiPrefix` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionRouteActions.test.tsx` |
| `modelSettings.staleModels` | none |
| `modelSettings.subscriptionNotice` | none |
| `modelSettings.voiceChanged` | none |
| `modelSettings.voiceChooseSpeechToSave` | none |
| `modelSettings.voiceChooseToolToSave` | `apps/mobile/src/routes/__tests__/SettingsModelCatalogReopen.test.tsx` |
| `modelSettings.voiceConsent` | none |
| `modelSettings.voicePairReviewDeclined` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsPanel.test.tsx` |
| `modelSettings.voiceReadFailed` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsPanel.test.tsx` |
| `modelSettings.voiceRestart` | none |
| `modelSettings.voiceSaveFailed` | `apps/mobile/src/voiceSettings/__tests__/LiveConversationToolsSettings.sqlite.test.tsx` |
| `modelSettings.voiceSaved` | none |
| `modelSettings.voiceTab` | `apps/mobile/src/voiceSettings/__tests__/OpenAiVoicePairForm.test.tsx` |
| `modelSettings.voiceUnavailable` | none |
| `navigation.tabs.conversation` | none |
| `navigation.tabs.conversationAccessibility` | none |
| `navigation.tabs.diet` | `apps/mobile/src/calendarModelSettings/__tests__/calendarCatalogReturn.test.tsx` |
| `navigation.tabs.dietAccessibility` | `apps/mobile/src/navigation/__tests__/NavigationMeasuredShortRail.test.tsx` |
| `navigation.tabs.overview` | `apps/mobile/src/routes/overview/OverviewDailyRegenerationAction.test.tsx` |
| `navigation.tabs.overviewAccessibility` | `apps/mobile/src/navigation/__tests__/NavigationMeasuredShortRail.test.tsx` |
| `navigation.tabs.records` | `apps/mobile/src/ragConversation/__tests__/ReportEvidenceInformationRow.test.tsx` |
| `navigation.tabs.recordsAccessibility` | `apps/mobile/src/navigation/__tests__/NavigationMeasuredShortRail.test.tsx` |
| `navigation.tabs.settings` | `apps/mobile/__tests__/SummaryVisualProbeEntry.test.tsx` |
| `navigation.tabs.settingsAccessibility` | `apps/mobile/src/navigation/__tests__/NavigationHostContinuity.test.tsx` |
| `nextVisit.appointment.deviceTimeZone` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitAppointmentIcon.test.tsx` |
| `nextVisit.appointment.error` | none |
| `nextVisit.appointment.fallbackTitle` | `apps/mobile/src/nextVisitQuestions/__tests__/NextVisitQuestionsScreen.test.tsx` |
| `nextVisit.appointment.heading` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.appointment.invalidCalendarTimeZone` | none |
| `nextVisit.appointment.loading` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.appointment.none` | `apps/mobile/src/nextVisitQuestions/__tests__/NextVisitQuestionsScreen.test.tsx` |
| `nextVisit.appointment.noneHelp` | `apps/mobile/src/nextVisitQuestions/__tests__/NextVisitQuestionsScreen.test.tsx` |
| `nextVisit.appointment.retry` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.appointment.timeUnavailable` | none |
| `nextVisit.caveat.conflicting_records` | `apps/mobile/src/routes/overview/CommittedVisitNotesReaders.sqlite.test.tsx` |
| `nextVisit.caveat.documents_exam_date_unknown` | `apps/mobile/src/ragConversation/__tests__/ConversationVisitNotesAfterDeletion.sqlite.test.tsx` |
| `nextVisit.caveat.incomplete_coverage` | `apps/mobile/src/routes/overview/CommittedVisitNotesReaders.sqlite.test.tsx` |
| `nextVisit.caveat.insufficient_evidence` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.caveat.no_matching_reviewed_memory` | `apps/mobile/src/routes/overview/SavedVisitQuestionNotes.sqlite.test.tsx` |
| `nextVisit.caveat.public_search_consent_required` | `apps/mobile/src/routes/overview/SavedVisitQuestionNotes.sqlite.test.tsx` |
| `nextVisit.caveat.public_search_empty` | `apps/mobile/src/routes/overview/SavedVisitQuestionNotes.sqlite.test.tsx` |
| `nextVisit.caveat.public_search_not_retained` | `apps/mobile/src/routes/overview/SavedVisitQuestionNotes.sqlite.test.tsx` |
| `nextVisit.caveat.public_search_unavailable` | `apps/mobile/src/routes/overview/SavedVisitQuestionNotes.sqlite.test.tsx` |
| `nextVisit.caveat.reviewed_memory_unavailable` | `apps/mobile/src/routes/overview/SavedVisitQuestionNotes.sqlite.test.tsx` |
| `nextVisit.clarification.additionalTesting.question` | none |
| `nextVisit.clarification.additionalTesting.rationale` | none |
| `nextVisit.clarification.careOptions.question` | `apps/mobile/src/routes/overview/OverviewVisitModelParity.sqlite.test.tsx` |
| `nextVisit.clarification.careOptions.rationale` | `apps/mobile/src/routes/overview/OverviewVisitModelParity.sqlite.test.tsx` |
| `nextVisit.clarification.carePlan.question` | none |
| `nextVisit.clarification.carePlan.rationale` | none |
| `nextVisit.clarification.conflictingRecords.question` | none |
| `nextVisit.clarification.conflictingRecords.rationale` | none |
| `nextVisit.clarification.followUp.question` | none |
| `nextVisit.clarification.followUp.rationale` | none |
| `nextVisit.clarification.medicationInformation.question` | none |
| `nextVisit.clarification.medicationInformation.rationale` | none |
| `nextVisit.clarification.preparationRecords.question` | none |
| `nextVisit.clarification.preparationRecords.rationale` | none |
| `nextVisit.clarification.symptomReview.question` | `apps/mobile/src/routes/overview/OverviewVisitSaveAfterReturn.sqlite.test.tsx` |
| `nextVisit.clarification.symptomReview.rationale` | `apps/mobile/src/routes/overview/OverviewVisitSaveAfterReturn.sqlite.test.tsx` |
| `nextVisit.clarification.symptomTiming.question` | none |
| `nextVisit.clarification.symptomTiming.rationale` | none |
| `nextVisit.clarification.testingPurpose.question` | none |
| `nextVisit.clarification.testingPurpose.rationale` | none |
| `nextVisit.clarification.unconfirmedResults.question` | none |
| `nextVisit.clarification.unconfirmedResults.rationale` | none |
| `nextVisit.clarification.visitPreparation.question` | none |
| `nextVisit.clarification.visitPreparation.rationale` | none |
| `nextVisit.clinicalNotice` | `apps/mobile/src/nextVisitQuestions/__tests__/shortQuestionList.test.tsx` |
| `nextVisit.evidence.close` | `apps/mobile/src/diet/__tests__/MealFoodSearchResultLayout.test.tsx` |
| `nextVisit.evidence.externalMedical` | none |
| `nextVisit.evidence.heading` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCitationRender.sqlite.test.tsx` |
| `nextVisit.evidence.noDate` | none |
| `nextVisit.evidence.open` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCitationRender.sqlite.test.tsx` |
| `nextVisit.evidence.personalRecord` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCitationRender.sqlite.test.tsx` |
| `nextVisit.evidence.reviewed` | none |
| `nextVisit.evidence.reviewedMemory` | none |
| `nextVisit.evidence.unknown` | none |
| `nextVisit.evidence.unreviewed` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCitationRender.sqlite.test.tsx` |
| `nextVisit.generation.action` | `apps/mobile/src/routes/overview/OverviewVisitQuestionsAppointmentPresence.test.tsx` |
| `nextVisit.generation.cancel` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStreaming.test.tsx` |
| `nextVisit.generation.cancelled` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStreaming.test.tsx` |
| `nextVisit.generation.clarificationNextStep` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.generation.consentRequired` | none |
| `nextVisit.generation.genericError` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStreaming.test.tsx` |
| `nextVisit.generation.invalidResult` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.generation.loading` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStreaming.test.tsx` |
| `nextVisit.generation.needsClarification` | none |
| `nextVisit.generation.providerChanged` | none |
| `nextVisit.generation.providerUnavailable` | none |
| `nextVisit.generation.refreshRequired` | `apps/mobile/__tests__/OverviewGeneratorTarget.test.tsx` |
| `nextVisit.generation.retry` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportSourceResolveOwner.test.tsx` |
| `nextVisit.generation.unavailable` | none |
| `nextVisit.introduction` | `apps/mobile/src/nextVisitQuestions/__tests__/savedQuestionsAppointment.test.tsx` |
| `nextVisit.provider.choose` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `nextVisit.provider.error` | `apps/mobile/src/aiFeatures/integration/__tests__/visitMealCitationEdits.sqlite.test.tsx` |
| `nextVisit.provider.heading` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.provider.loading` | `apps/mobile/src/aiFeatures/integration/__tests__/NextVisitQuestionsRoute.test.tsx` |
| `nextVisit.provider.onDevice` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `nextVisit.provider.remote` | `apps/mobile/src/nextVisitQuestions/__tests__/NextVisitQuestionsScreen.test.tsx` |
| `nextVisit.provider.retry` | `apps/mobile/src/aiFeatures/integration/__tests__/visitMealCitationEdits.sqlite.test.tsx` |
| `nextVisit.provider.unavailable` | none |
| `nextVisit.provider.unselected` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.recipient.chatgpt` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionAdaptiveLayout.test.tsx` |
| `nextVisit.recipient.onDevice` | none |
| `nextVisit.review.cancel` | `apps/mobile/src/nextVisitQuestions/__tests__/shortQuestionList.test.tsx` |
| `nextVisit.review.count` | none |
| `nextVisit.review.empty` | none |
| `nextVisit.review.heading` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `nextVisit.review.helper` | none |
| `nextVisit.review.important` | `apps/mobile/src/nextVisitQuestions/__tests__/shortQuestionList.test.tsx` |
| `nextVisit.review.markImportant` | `apps/mobile/src/nextVisitQuestions/__tests__/shortQuestionList.test.tsx` |
| `nextVisit.review.markRoutine` | `apps/mobile/src/nextVisitQuestions/__tests__/InlineVisitQuestionCard.test.tsx` |
| `nextVisit.review.memoryRetry` | none |
| `nextVisit.review.moveDown` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `nextVisit.review.moveUp` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `nextVisit.review.questionLabel` | `apps/mobile/src/nextVisitQuestions/__tests__/shortQuestionList.test.tsx` |
| `nextVisit.review.rationaleLabel` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `nextVisit.review.remove` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `nextVisit.review.routine` | `apps/mobile/src/assistantAppearance/__tests__/StartupMinimumAppearanceGate.test.tsx` |
| `nextVisit.review.save` | `apps/mobile/src/nextVisitQuestions/__tests__/shortQuestionList.test.tsx` |
| `nextVisit.review.saveError` | `apps/mobile/src/nextVisitQuestions/__tests__/routeState.test.tsx` |
| `nextVisit.review.saveHint` | `apps/mobile/src/nextVisitQuestions/__tests__/shortQuestionList.test.tsx` |
| `nextVisit.review.saved` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationVisitQuestionCard.test.tsx` |
| `nextVisit.review.saving` | `apps/mobile/src/nextVisitQuestions/__tests__/routeState.test.tsx` |
| `nextVisit.save.sourceChanged` | `apps/mobile/__tests__/OverviewGeneratorTarget.test.tsx` |
| `nextVisit.saved.edit` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `nextVisit.saved.empty` | `apps/mobile/src/nextVisitQuestions/__tests__/generationStates.test.tsx` |
| `nextVisit.saved.error` | `apps/mobile/src/nextVisitQuestions/__tests__/savedQuestionsAppointment.test.tsx` |
| `nextVisit.saved.generateAgain` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `nextVisit.saved.heading` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationReadOnlyVisitCard.sqlite.test.tsx` |
| `nextVisit.saved.introduction` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `nextVisit.saved.loading` | `apps/mobile/src/nextVisitQuestions/__tests__/savedQuestionsAppointment.test.tsx` |
| `nextVisit.saved.retry` | `apps/mobile/src/nextVisitQuestions/__tests__/savedQuestionsAppointment.test.tsx` |
| `nextVisit.selection.required` | none |
| `nextVisit.selection.unavailable` | none |
| `nextVisit.title` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `onboarding.stepCount` | none |
| `onboarding.stepLabel` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingGeometry.test.tsx` |
| `onboarding.sync.aiClassificationNote` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.calendarItem` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.calendarNote` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.completedTitle` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.description` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `onboarding.sync.descriptionCalendarOnly` | `apps/mobile/src/onboarding/__tests__/RecordSyncAccessibilityAndVariants.test.tsx` |
| `onboarding.sync.descriptionCombined` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.emptySelectionHint` | none |
| `onboarding.sync.emptySelectionHintCombined` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingFlow.test.tsx` |
| `onboarding.sync.enable` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `onboarding.sync.enterApp` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.groupCalendar` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.groupHealth` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.later` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `onboarding.sync.partialFailureMessage` | `apps/mobile/src/onboarding/__tests__/RecordSyncPartialFailure.test.tsx` |
| `onboarding.sync.partialFailureTitle` | `apps/mobile/src/onboarding/__tests__/RecordSyncPartialFailure.test.tsx` |
| `onboarding.sync.permissionHint` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `onboarding.sync.permissionHintCalendarOnly` | `apps/mobile/src/onboarding/__tests__/RecordSyncAccessibilityAndVariants.test.tsx` |
| `onboarding.sync.permissionHintCombined` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.progressCount` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.progressNote` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.progressPreparing` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.progressRingCompletedLabel` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.progressRingLabel` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.progressRingPartialFailureLabel` | `apps/mobile/src/onboarding/__tests__/RecordSyncPartialFailure.test.tsx` |
| `onboarding.sync.progressRingPreparingLabel` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.progressTitle` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.retryable` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingFlow.test.tsx` |
| `onboarding.sync.saveFailed` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingFlow.test.tsx` |
| `onboarding.sync.savingAnnouncement` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.selectionSummary` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `onboarding.sync.slowHint` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.slowNote` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.startWithoutWaiting` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.startWithoutWaitingHint` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.sync.title` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `onboarding.sync.titleCalendarOnly` | `apps/mobile/src/onboarding/__tests__/RecordSyncAccessibilityAndVariants.test.tsx` |
| `onboarding.sync.titleCombined` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `onboarding.welcome.body` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingGeometry.test.tsx` |
| `onboarding.welcome.disclaimer` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingGeometry.test.tsx` |
| `onboarding.welcome.start` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingGeometry.test.tsx` |
| `onboarding.welcome.title` | `apps/mobile/src/onboarding/__tests__/FirstRunOnboardingGeometry.test.tsx` |
| `overview.analysis.back` | `apps/mobile/src/routes/overview/OverviewInitialAnalysisPanel.test.tsx` |
| `overview.analysis.backText` | `apps/mobile/src/routes/overview/OverviewInitialAnalysisPanel.test.tsx` |
| `overview.analysis.busy` | `apps/mobile/src/routes/overview/OverviewInitialAnalysisPanel.test.tsx` |
| `overview.analysis.create` | `apps/mobile/src/routes/overview/SharedReportReadingLayout.test.tsx` |
| `overview.analysis.empty` | `apps/mobile/src/routes/overview/OverviewInitialAnalysisPanel.test.tsx` |
| `overview.analysis.needsRecords` | `apps/mobile/src/routes/overview/OverviewReportNavigation.test.tsx` |
| `overview.analysis.open` | `apps/mobile/src/routes/overview/OverviewReportDateMissing.test.tsx` |
| `overview.analysis.savedReportDate` | `apps/mobile/src/routes/overview/OverviewSavedVisitCoveredChange.sqlite.test.tsx` |
| `overview.artifact.dailyTitle` | `apps/mobile/src/routes/overview/OverviewDailyTombstoneColdLookup.sqlite.test.tsx` |
| `overview.artifact.error` | `apps/mobile/src/routes/overview/OverviewSavedVisitPreviewState.sqlite.test.tsx` |
| `overview.artifact.possibilityTitle` | `apps/mobile/src/routes/overview/OverviewAnalysisSection.test.tsx` |
| `overview.artifact.retryRead` | `apps/mobile/src/routes/overview/OverviewSavedVisitPreviewState.sqlite.test.tsx` |
| `overview.artifact.visitTitle` | `apps/mobile/src/routes/overview/OverviewVisitQuestionsAppointmentPresence.test.tsx` |
| `overview.assistantAnalysis` | `apps/mobile/src/routes/overview/OverviewAnalysisSection.test.tsx` |
| `overview.bloodPressure.changeBothDown` | `apps/mobile/src/routes/overview/overviewBloodPressureChange.test.tsx` |
| `overview.bloodPressure.changeBothUp` | `apps/mobile/src/routes/overview/overviewBloodPressureChange.test.tsx` |
| `overview.bloodPressure.changeDiastolicDown` | `apps/mobile/src/routes/overview/overviewBloodPressureChange.test.tsx` |
| `overview.bloodPressure.changeDiastolicUp` | none |
| `overview.bloodPressure.changeDownUp` | `apps/mobile/src/routes/overview/overviewBloodPressureChange.test.tsx` |
| `overview.bloodPressure.changeSystolicDown` | none |
| `overview.bloodPressure.changeSystolicUp` | `apps/mobile/src/routes/overview/overviewBloodPressureChange.test.tsx` |
| `overview.bloodPressure.changeUpDown` | `apps/mobile/src/routes/overview/overviewBloodPressureChange.test.tsx` |
| `overview.bloodPressure.compareDevices` | none |
| `overview.bloodPressure.compareUnavailable` | none |
| `overview.bloodPressure.emptyUnpaired` | `apps/mobile/src/routes/overview/OverviewBloodPressureTile.test.tsx` |
| `overview.bloodPressure.measuredAt` | none |
| `overview.bloodPressure.readingLabel` | `apps/mobile/src/routes/overview/OverviewBloodPressureCard.test.tsx` |
| `overview.bloodPressure.summaryLabel` | `apps/mobile/src/routes/overview/OverviewBloodPressureCard.test.tsx` |
| `overview.changeObservedWeekly` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.changeStepsDown` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.changeStepsSame` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.changeStepsUp` | `apps/mobile/src/routes/overview/useDeferredOverviewSteps.test.tsx` |
| `overview.changeSubjectBloodPressure` | `apps/mobile/src/routes/overview/overviewBloodPressureChange.test.tsx` |
| `overview.changeSubjectHeart` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.changeSubjectRestingHeart` | none |
| `overview.changeSubjectSleep` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.changeSubjectWalkingHeart` | none |
| `overview.changeSubjectWeight` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.changeSubjectWorkout` | `apps/mobile/src/routes/overview/OverviewRecentChangesLayout.test.tsx` |
| `overview.changeTodaySteps` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.changeWeekly` | `apps/mobile/src/routes/overview/useDeferredOverviewSteps.test.tsx` |
| `overview.comparisonCoverage` | `apps/mobile/src/routes/overview/useDeferredOverviewSteps.test.tsx` |
| `overview.comparisonPreviousPeriod` | `apps/mobile/src/routes/overview/useDeferredOverviewSteps.test.tsx` |
| `overview.comparisonRecentPeriod` | `apps/mobile/src/routes/overview/useDeferredOverviewSteps.test.tsx` |
| `overview.comparisonRowCoverage` | none |
| `overview.connectHealthData` | `apps/mobile/src/routes/overview/OverviewDailyEligibilityRoute.sqlite.test.tsx` |
| `overview.dailyLatest` | `apps/mobile/src/routes/overview/SelectedOverviewBodyMass.sqlite.test.tsx` |
| `overview.dailyMean` | `apps/mobile/src/layout/PassiveSurfaceOutline.test.tsx` |
| `overview.dailySum` | `apps/mobile/src/routes/overview/SelectedOverviewWorkoutDuration.sqlite.test.tsx` |
| `overview.duration.hoursMinutes` | `apps/mobile/src/ui/charts/__tests__/ChartPlotDuration.test.tsx` |
| `overview.greeting` | none |
| `overview.healthOverview` | `apps/mobile/src/routes/overview/OverviewStepsEmptyCoverage.test.tsx` |
| `overview.heartPanel` | `apps/mobile/src/routes/overview/OverviewHeartPanelRetryFocus.test.tsx` |
| `overview.heartPanelEmpty` | none |
| `overview.heartPanelRange` | `apps/mobile/src/routes/overview/OverviewHeartPanel.test.tsx` |
| `overview.heartPrimaryFailedLabel` | `apps/mobile/src/routes/overview/OverviewHeartPanelFollowups.test.tsx` |
| `overview.heartRowFailedLabel` | `apps/mobile/src/routes/overview/OverviewHeartPanelRetryFocus.test.tsx` |
| `overview.heartRowFailedMark` | none |
| `overview.measurementUnknown` | `apps/mobile/src/routes/overview/OverviewSleepStageTimeline.test.tsx` |
| `overview.metricBloodPressure` | `apps/mobile/src/routes/overview/OverviewBloodPressureCard.test.tsx` |
| `overview.metricBodyMass` | `apps/mobile/src/routes/overview/SelectedOverviewBodyMass.sqlite.test.tsx` |
| `overview.metricCancel` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricChartCoverage` | none |
| `overview.metricChartDailySeries` | `apps/mobile/src/layout/PassiveSurfaceOutline.test.tsx` |
| `overview.metricChartSource` | `apps/mobile/src/layout/PassiveSurfaceOutline.test.tsx` |
| `overview.metricChartTitle` | `apps/mobile/src/layout/PassiveSurfaceOutline.test.tsx` |
| `overview.metricChartWindow` | `apps/mobile/src/routes/overview/OverviewMetricsReadFailure.test.tsx` |
| `overview.metricChartWindowEmpty` | `apps/mobile/src/routes/overview/OverviewMetricCardEmpty.test.tsx` |
| `overview.metricChoose` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricEdit` | `apps/mobile/src/routes/overview/OverviewStepsEmptyCoverage.test.tsx` |
| `overview.metricEmpty` | `apps/mobile/src/routes/overview/OverviewHeartPanelRetryFocus.test.tsx` |
| `overview.metricError` | `apps/mobile/src/routes/overview/OverviewHeartPanelSectionTimeout.test.tsx` |
| `overview.metricHeartRate` | `apps/mobile/src/routes/overview/OverviewHeartPanelRetryFocus.test.tsx` |
| `overview.metricLoading` | `apps/mobile/src/routes/overview/OverviewMetricStatus.test.tsx` |
| `overview.metricLoadingLabel` | `apps/mobile/src/routes/overview/OverviewMetricStatus.test.tsx` |
| `overview.metricMoveDown` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricMoveUp` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricPartialError` | `apps/mobile/src/routes/overview/OverviewMetricsRetryPaths.test.tsx` |
| `overview.metricReorder` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricReorderHint` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricReorderPosition` | none |
| `overview.metricSave` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricSaveError` | `apps/mobile/src/routes/overview/OverviewWidgetPaintedDrop.test.tsx` |
| `overview.metricSelectedStatus` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricSelectionLoadError` | `apps/mobile/src/routes/overview/OverviewWidgetSelection.sqlite.test.tsx` |
| `overview.metricSelectionLoading` | `apps/mobile/src/routes/overview/OverviewBloodPressureSelectionSave.sqlite.test.tsx` |
| `overview.metricSelectionTitle` | `apps/mobile/src/routes/overview/OverviewBloodPressureSelectionSave.sqlite.test.tsx` |
| `overview.metricSleep` | `apps/mobile/src/routes/overview/OverviewWidgetEdgeOwnership.test.tsx` |
| `overview.metricStale` | `apps/mobile/src/routes/overview/OverviewBloodPressureTile.test.tsx` |
| `overview.metricSteps` | `apps/mobile/src/routes/overview/OverviewWidgetEdgeOwnership.test.tsx` |
| `overview.metricStepsUnassigned` | `apps/mobile/src/routes/overview/OverviewStepsEmptyCoverage.test.tsx` |
| `overview.metricTruncated` | `apps/mobile/src/routes/overview/OverviewBloodPressureTile.test.tsx` |
| `overview.metricUnit.minutes` | `apps/mobile/src/ui/charts/__tests__/WorkoutDurationTooltip.test.tsx` |
| `overview.metricUnit.steps` | `apps/mobile/src/routes/overview/useDeferredOverviewSteps.test.tsx` |
| `overview.metricUnselectedStatus` | `apps/mobile/src/routes/overview/OverviewMetricSelectionEditor.test.tsx` |
| `overview.metricWidgetMoveHint` | `apps/mobile/src/routes/overview/OverviewWidgetEdgeOwnership.test.tsx` |
| `overview.metricWindowEmpty` | `apps/mobile/src/routes/overview/OverviewStepsEmptyCoverage.test.tsx` |
| `overview.newRecording` | none |
| `overview.nextAppointment` | `apps/mobile/src/routes/__tests__/OverviewNextVisitLayout.test.tsx` |
| `overview.nextVisitLoading` | `apps/mobile/src/aiFeatures/integration/__tests__/OverviewNextAppointmentParity.sqlite.test.tsx` |
| `overview.noAppointment` | `apps/mobile/src/routes/overview/OverviewWorkoutForegroundInterruptedProof.test.tsx` |
| `overview.noChanges` | `apps/mobile/src/routes/overview/useDeferredOverviewSteps.test.tsx` |
| `overview.noRecentRecord` | none |
| `overview.openSchedule` | `apps/mobile/src/routes/overview/OverviewWorkoutForegroundInterruptedProof.test.tsx` |
| `overview.partialToday` | none |
| `overview.preparationError` | none |
| `overview.preparationLoading` | none |
| `overview.preparationPending` | none |
| `overview.preparationQuestions` | none |
| `overview.prepareVisit` | none |
| `overview.recentChanges` | `apps/mobile/src/routes/overview/useDeferredOverviewSteps.test.tsx` |
| `overview.recentChangesDown` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.recentChangesEmpty` | `apps/mobile/src/routes/overview/OverviewRecentChangesNavigation.test.tsx` |
| `overview.recentChangesError` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.recentChangesLoading` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.recentChangesOpenHint` | `apps/mobile/src/routes/overview/OverviewRecentChangesNavigation.test.tsx` |
| `overview.recentChangesSame` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.recentChangesUnavailable` | `apps/mobile/src/routes/overview/OverviewRecentChangesNavigation.test.tsx` |
| `overview.recentChangesUp` | `apps/mobile/src/routes/overview/OverviewCompactChanges.test.tsx` |
| `overview.recentRecord` | none |
| `overview.recordedDayMean` | none |
| `overview.savedQuestionCount` | none |
| `overview.sleepStageInterval` | `apps/mobile/src/routes/overview/SelectedOverviewSleepEpisode.sqlite.test.tsx` |
| `overview.sleepStagesUnavailable` | `apps/mobile/src/routes/overview/OverviewMetricCardEmpty.test.tsx` |
| `overview.sleepTimeAsleep` | `apps/mobile/src/routes/overview/OverviewMetricCardEmpty.test.tsx` |
| `overview.sourceUnknown` | `apps/mobile/src/routes/overview/OverviewWorkoutOrdinaryDiscard.sqlite.test.tsx` |
| `overview.title` | `apps/mobile/src/routes/overview/OverviewDailyEligibilityRoute.sqlite.test.tsx` |
| `overview.widget.archiveUnconfirmed` | `apps/mobile/src/routes/overview/OverviewInitialAnalysisPanel.test.tsx` |
| `overview.widget.blocked.connection` | `apps/mobile/src/routes/overview/OverviewPossibilityOwnedHideRetirement.sqlite.test.tsx` |
| `overview.widget.blocked.model` | `apps/mobile/src/routes/overview/OverviewPossibilitySelectionFailure.test.tsx` |
| `overview.widget.blocked.restore` | `apps/mobile/src/routes/overview/OverviewPossibilityReadAndRequestFailure.test.tsx` |
| `overview.widget.blocked.saving` | `apps/mobile/src/routes/overview/OverviewPossibilityRetryRouteRetirement.sqlite.test.tsx` |
| `overview.widget.blocked.unsaved` | none |
| `overview.widget.daily.create` | `apps/mobile/src/routes/overview/OverviewWidgetStatusLine.test.tsx` |
| `overview.widget.daily.empty` | `apps/mobile/src/routes/overview/OverviewDailyTombstoneColdLookup.sqlite.test.tsx` |
| `overview.widget.daily.error` | `apps/mobile/src/routes/overview/OverviewWidgetLoadingTiming.test.tsx` |
| `overview.widget.daily.loading` | `apps/mobile/src/routes/overview/OverviewWidgetStatusLine.test.tsx` |
| `overview.widget.possibility.conversationHidden` | `apps/mobile/src/routes/overview/OverviewModelIndependentReports.sqlite.test.tsx` |
| `overview.widget.possibility.create` | `apps/mobile/src/routes/overview/OverviewPossibilityRemoval.sqlite.test.tsx` |
| `overview.widget.possibility.empty` | `apps/mobile/src/routes/overview/OverviewReportLateOwnership.sqlite.test.tsx` |
| `overview.widget.possibility.error` | `apps/mobile/src/routes/overview/StartupReportLiveAdoption.test.tsx` |
| `overview.widget.possibility.evidenceDeleted` | `apps/mobile/src/routes/overview/OverviewPossibilityWithdrawal.sqlite.test.tsx` |
| `overview.widget.possibility.generating` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityEntry.sqlite.test.tsx` |
| `overview.widget.possibility.linkedMaterialDeleted` | none |
| `overview.widget.possibility.loading` | `apps/mobile/src/routes/overview/OverviewInitialAnalysisPanel.test.tsx` |
| `overview.widget.recover.retry` | `apps/mobile/src/routes/overview/OverviewPossibilitySelectionFailure.test.tsx` |
| `overview.widget.recover.save` | none |
| `overview.widget.visit.answerUnverified` | `apps/mobile/src/routes/overview/OverviewVisitReplyRecovery.sqlite.test.tsx` |
| `overview.widget.visit.create` | `apps/mobile/src/routes/overview/OverviewVisitQuestionsAppointmentPresence.test.tsx` |
| `overview.widget.visit.creating` | `apps/mobile/src/routes/overview/OverviewVisitQuestionsSection.test.tsx` |
| `overview.widget.visit.creatingEmpty` | `apps/mobile/src/routes/overview/OverviewVisitQuestionsSection.test.tsx` |
| `overview.widget.visit.empty` | `apps/mobile/src/routes/overview/OverviewVisitQuestionsAppointmentPresence.test.tsx` |
| `overview.widget.visit.error` | `apps/mobile/src/routes/overview/OverviewVisitQuestionsSection.test.tsx` |
| `overview.widget.visit.loading` | `apps/mobile/__tests__/OverviewGeneratorSession.test.tsx` |
| `overview.widget.visit.noSupportedTopic` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionsOtherRecords.sqlite.test.tsx` |
| `overview.widget.visit.recentHealthEmpty` | `apps/mobile/src/routes/overview/OverviewVisitModelParity.sqlite.test.tsx` |
| `overview.widget.visit.recordsUnread` | `apps/mobile/src/routes/overview/OverviewVisitReplyRecovery.sqlite.test.tsx` |
| `overview.workoutHeartUnavailable` | `apps/mobile/src/routes/overview/OverviewHeartPanelRowRetrySettle.test.tsx` |
| `probe.cleanup` | none |
| `probe.layout.continue` | none |
| `probe.layout.done` | none |
| `probe.layout.fontScale` | none |
| `probe.layout.keyboardHidden` | none |
| `probe.layout.keyboardVisible` | none |
| `probe.layout.largeTextDisabled` | none |
| `probe.layout.largeTextEnabled` | none |
| `probe.layout.layoutObservation` | none |
| `probe.layout.noteLabel` | none |
| `probe.layout.notePlaceholder` | none |
| `probe.layout.scrollContent` | none |
| `probe.layout.title` | none |
| `probe.microphone.consent` | none |
| `probe.microphone.consented` | none |
| `probe.microphone.finish` | none |
| `probe.microphone.notice` | none |
| `probe.microphone.resume` | none |
| `probe.microphone.start` | none |
| `probe.microphone.title` | none |
| `probe.nextVisit.boundary` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `probe.nextVisit.closeTools` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `probe.nextVisit.complete` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `probe.nextVisit.open` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `probe.nextVisit.reload` | none |
| `probe.nextVisit.tools` | `apps/mobile/__tests__/NextVisitQuestionsProbe.test.tsx` |
| `probe.provider.loginCancel` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `probe.provider.loginReturn` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `probe.provider.request` | none |
| `probe.provider.reset` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `probe.provider.sessionCancel` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `probe.provider.signOutReopen` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `probe.provider.signOutStart` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `probe.visit.consentResult` | none |
| `probe.visit.declineConsent` | none |
| `probe.visit.failure` | none |
| `probe.visit.modeRequired` | none |
| `probe.visit.notice` | none |
| `probe.visit.prepare` | none |
| `probe.visit.running` | none |
| `probe.visit.title` | none |
| `provider.accounts.rowLabel` | none |
| `provider.accounts.status.checking` | `apps/mobile/src/routes/__tests__/SettingsExternalProviders.test.tsx` |
| `provider.accounts.status.connected` | `apps/mobile/src/routes/__tests__/SettingsExternalProviders.test.tsx` |
| `provider.accounts.status.disconnected` | `apps/mobile/src/routes/__tests__/SettingsExternalProviders.test.tsx` |
| `provider.accounts.status.unavailable` | `apps/mobile/src/routes/__tests__/SettingsExternalProviders.test.tsx` |
| `provider.apple.available` | none |
| `provider.apple.disabled` | none |
| `provider.apple.generationFailed` | none |
| `provider.apple.modelNotReady` | none |
| `provider.apple.unavailable` | none |
| `provider.apple.unsupportedDevice` | none |
| `provider.apple.unsupportedLanguage` | none |
| `provider.pcc.entitlementRequired` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsApiKeyProviders.test.tsx` |
| `provider.pcc.privacy` | `apps/mobile/src/providers/selection/__tests__/PrivateCloudComputeDisclosure.test.tsx` |
| `provider.pcc.processing` | `apps/mobile/src/voiceSettings/__tests__/VoiceSettingsApiKeyProviders.test.tsx` |
| `provider.pcc.quotaExceeded` | none |
| `provider.pcc.recipient` | `apps/mobile/src/providers/selection/__tests__/PrivateCloudComputeDisclosure.test.tsx` |
| `provider.pcc.unavailable` | none |
| `provider.pcc.unsupportedOS` | `apps/mobile/src/providers/selection/__tests__/ChatGPTDisplayCatalog.test.tsx` |
| `provider.selection.appleDisabled` | `apps/mobile/src/aiFeatures/integration/__tests__/modelPlatformUnavailablePresentation.test.tsx` |
| `provider.selection.appleModelNotReady` | `apps/mobile/src/aiFeatures/integration/__tests__/modelPlatformUnavailablePresentation.test.tsx` |
| `provider.selection.appleRequiresNewerSystem` | `apps/mobile/src/aiFeatures/integration/__tests__/modelPlatformUnavailablePresentation.test.tsx` |
| `provider.selection.appleStatusError` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider.selection.appleUnavailable` | none |
| `provider.selection.appleUnsupportedDevice` | none |
| `provider.selection.appleUnsupportedLanguage` | `apps/mobile/src/aiFeatures/integration/__tests__/modelPlatformUnavailablePresentation.test.tsx` |
| `provider.selection.cancel` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionRouteActions.test.tsx` |
| `provider.selection.capabilitiesSummary` | none |
| `provider.selection.capability.audio` | `apps/mobile/src/agent/execution/__tests__/OverseasTransferSheetChoice.test.tsx` |
| `provider.selection.capability.image` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionRouteActions.test.tsx` |
| `provider.selection.capability.streaming` | none |
| `provider.selection.capability.structuredOutput` | none |
| `provider.selection.capability.text` | none |
| `provider.selection.capability.toolCalling` | `apps/mobile/src/ragConversation/__tests__/EmptyAssistantBubble.test.tsx` |
| `provider.selection.chatGPTAccountMissingScope` | `apps/mobile/src/providers/selection/__tests__/ProviderCatalogAccount.test.tsx` |
| `provider.selection.chatGPTAccountName` | `apps/mobile/src/providers/selection/__tests__/ProviderCatalogAccount.test.tsx` |
| `provider.selection.chatGPTAccountReadError` | `apps/mobile/src/routes/__tests__/SettingsRouteAccountSummary.test.tsx` |
| `provider.selection.chatGPTAccountRequired` | none |
| `provider.selection.chatGPTAccountSignedIn` | `apps/mobile/src/providers/selection/__tests__/CatalogAccountAlignment.test.tsx` |
| `provider.selection.chatGPTAccountSignedOut` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionFlow.test.tsx` |
| `provider.selection.chatGPTAccountsConnected` | `apps/mobile/src/routes/__tests__/SettingsRouteAccountSummary.test.tsx` |
| `provider.selection.chatGPTAccountsOverview` | `apps/mobile/src/routes/__tests__/SettingsRouteAccountSummary.test.tsx` |
| `provider.selection.chatGPTCancelLogin` | `apps/mobile/e2e/__tests__/providerSelectionProbeControls.test.tsx` |
| `provider.selection.chatGPTChecking` | `apps/mobile/src/routes/__tests__/SettingsRouteAccountSummary.test.tsx` |
| `provider.selection.chatGPTChooseAccount` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionFlow.signOut.test.tsx` |
| `provider.selection.chatGPTLoadModels` | `apps/mobile/src/providers/selection/__tests__/ProviderCatalogAccount.test.tsx` |
| `provider.selection.chatGPTLoginCancelled` | none |
| `provider.selection.chatGPTLoginSuccess` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionFlow.authReturn.test.tsx` |
| `provider.selection.chatGPTModelsLoaded` | none |
| `provider.selection.chatGPTModelsUnavailable` | `apps/mobile/src/providers/selection/__tests__/ProviderCatalogAccount.test.tsx` |
| `provider.selection.chatGPTNoAccounts` | `apps/mobile/src/providers/selection/__tests__/AccountPresentation.test.tsx` |
| `provider.selection.chatGPTNoLinkedAccounts` | `apps/mobile/src/routes/__tests__/SettingsRouteAccountSummary.test.tsx` |
| `provider.selection.chatGPTReauthorize` | `apps/mobile/src/providers/selection/__tests__/ProviderCatalogAccount.test.tsx` |
| `provider.selection.chatGPTSignIn` | `apps/mobile/src/routes/__tests__/SettingsRouteAccountSummary.test.tsx` |
| `provider.selection.chatGPTSignOutAccount` | `apps/mobile/src/providers/selection/__tests__/AccountConnectionActions.test.tsx` |
| `provider.selection.chatGPTSignOutFailed` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionFlow.signOut.test.tsx` |
| `provider.selection.chatGPTSignOutLocalOnly` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionFlow.signOut.test.tsx` |
| `provider.selection.chatGPTSignOutRemoteConfirmed` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionFlow.signOut.test.tsx` |
| `provider.selection.chatGPTSigningOut` | `apps/mobile/src/providers/selection/__tests__/SettingsAccountsPanels.test.tsx` |
| `provider.selection.confirmApple` | none |
| `provider.selection.confirmRemote` | none |
| `provider.selection.introduction` | `apps/mobile/src/providers/selection/__tests__/FeatureModelMeasuredRail.test.tsx` |
| `provider.selection.noDeclaredCapabilities` | none |
| `provider.selection.onDeviceHeading` | `apps/mobile/src/providers/selection/__tests__/PrivateCloudComputeDisclosure.test.tsx` |
| `provider.selection.onDevicePrivacy` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionRouteActions.test.tsx` |
| `provider.selection.remoteHeading` | none |
| `provider.selection.remotePrivacy` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionAdaptiveLayout.test.tsx` |
| `provider.selection.rowHint` | `apps/mobile/src/aiFeatures/integration/__tests__/modelChatGPTForegroundTitle.test.tsx` |
| `provider.selection.rowLoading` | `apps/mobile/src/aiFeatures/integration/__tests__/modelChatGPTForegroundTitle.test.tsx` |
| `provider.selection.rowOpenSettings` | none |
| `provider.selection.rowPrompt` | `apps/mobile/src/aiFeatures/integration/__tests__/AiProviderSelectorRow.test.tsx` |
| `provider.selection.rowSavedPendingLabel` | `apps/mobile/src/aiFeatures/integration/__tests__/modelSavedChatGPTPresentation.test.tsx` |
| `provider.selection.rowSavedUnverifiedLabel` | none |
| `provider.selection.rowTitle` | `apps/mobile/src/aiFeatures/integration/__tests__/modelChatGPTForegroundTitle.test.tsx` |
| `provider.selection.rowUnavailable` | `apps/mobile/src/aiFeatures/integration/__tests__/modelPccPresentation.test.tsx` |
| `provider.selection.saveInProgressConfirm` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UICheckbox.integration.test.tsx` |
| `provider.selection.saveInProgressMessage` | none |
| `provider.selection.saveInProgressTitle` | none |
| `provider.selection.selectPrompt` | `apps/mobile/src/routes/__tests__/SettingsRouteAccountSummary.test.tsx` |
| `provider.selection.selectedPrefix` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionAdaptiveLayout.test.tsx` |
| `provider.selection.storageLoadError` | `apps/mobile/src/aiFeatures/integration/__tests__/AiFeatureScreenLeaveNavigation.test.tsx` |
| `provider.selection.storageSaveError` | `apps/mobile/src/providers/selection/__tests__/FeatureMenuCatalogOwnership.test.tsx` |
| `provider.selection.title` | `apps/mobile/src/providers/selection/__tests__/FeatureModelMeasuredRail.test.tsx` |
| `provider.selection.unavailableProvider` | none |
| `provider.selection.unavailableSelection` | none |
| `provider.selection.unsupportedCapabilities` | `apps/mobile/src/providers/selection/__tests__/ProviderSelectionAdaptiveLayout.test.tsx` |
| `provider.usage.amountOf` | none |
| `provider.usage.billing` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.credits` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.failed` | none |
| `provider.usage.fiveHour` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.loading` | none |
| `provider.usage.open` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.openCredits` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.openHint` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.openPromotionalCredits` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyIssuanceGuide.test.tsx` |
| `provider.usage.openProviderBilling` | `apps/mobile/src/providers/apiKey/__tests__/ApiKeyIssuanceGuide.test.tsx` |
| `provider.usage.percent` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.reportedCheck` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedCheckAgain` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedCost` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedCostAwaitingPeriod` | `apps/mobile/src/providers/apiKey/__tests__/ReportedCostMonthStart.test.tsx` |
| `provider.usage.reportedCostChecking` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedCostEarlier` | `apps/mobile/src/providers/__tests__/ProviderReportedCostSection.test.tsx` |
| `provider.usage.reportedCostFailed` | `apps/mobile/src/providers/__tests__/ProviderReportedCostSection.test.tsx` |
| `provider.usage.reportedCostNoData` | `apps/mobile/src/providers/__tests__/ProviderReportedCostSection.test.tsx` |
| `provider.usage.reportedCostNotChecked` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedCostRefused` | `apps/mobile/src/providers/__tests__/ProviderReportedCostSection.test.tsx` |
| `provider.usage.reportedDefault` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedFreshness` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedObserved` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedPartial` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reportedPeriod` | none |
| `provider.usage.reportedTitle` | `apps/mobile/src/providers/apiKey/__tests__/AnthropicReportedUsagePanel.test.tsx` |
| `provider.usage.reset` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.title` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.unavailable` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `provider.usage.weekly` | `apps/mobile/src/providers/__tests__/ProviderUsageSection.test.tsx` |
| `publicWeb.check` | `apps/mobile/src/externalMedicalEvidence/__tests__/PublicWebSourceLinks.test.tsx` |
| `publicWeb.generatedHint` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UICitedReopen.sqlite.test.tsx` |
| `publicWeb.open` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UICitedReopen.sqlite.test.tsx` |
| `publicWeb.prefix` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UICitedReopen.sqlite.test.tsx` |
| `publicWeb.unavailable` | `apps/mobile/src/externalMedicalEvidence/__tests__/PublicWebSourceLinks.test.tsx` |
| `ragConversation.a2ui.chooseDate` | `apps/mobile/src/dateSelection/__tests__/DateSelectionConversationCallers.test.tsx` |
| `ragConversation.a2ui.chooseDateTime` | `apps/mobile/src/dateSelection/__tests__/DateSelectionConversationCallers.test.tsx` |
| `ragConversation.a2ui.chooseTime` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UILocalDate.integration.test.tsx` |
| `ragConversation.a2ui.confirmDateTime` | `apps/mobile/src/dateSelection/__tests__/DateSelectionConversationCallers.test.tsx` |
| `ragConversation.a2ui.confirmTime` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UILocalDate.integration.test.tsx` |
| `ragConversation.a2ui.filterChoices` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIChoiceChips.integration.test.tsx` |
| `ragConversation.a2ui.noMatchingChoice` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIChoiceFilter.integration.test.tsx` |
| `ragConversation.archivedCitation.publicWeb` | none |
| `ragConversation.attachment.files` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `ragConversation.attachment.health` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `ragConversation.attachment.local` | none |
| `ragConversation.attachment.materials` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `ragConversation.attachment.open` | `apps/mobile/src/routes/overview/OverviewRootKeyboardGap.test.tsx` |
| `ragConversation.attachment.photos` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `ragConversation.attachment.recordings` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `ragConversation.attachment.remote` | none |
| `ragConversation.attachment.saved` | none |
| `ragConversation.attachment.unavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationAttachmentPopover.test.tsx` |
| `ragConversation.attachment.unsupported` | none |
| `ragConversation.availability.categories` | none |
| `ragConversation.availability.category.appointment` | none |
| `ragConversation.availability.category.doseEvent` | none |
| `ragConversation.availability.category.encounter` | none |
| `ragConversation.availability.category.evidenceSpan` | none |
| `ragConversation.availability.category.healthObservation` | none |
| `ragConversation.availability.category.manualHistory` | none |
| `ragConversation.availability.category.medicationAssertion` | none |
| `ragConversation.availability.category.medicationDefinition` | none |
| `ragConversation.availability.category.sourceRecord` | none |
| `ragConversation.availability.category.symptomEntry` | none |
| `ragConversation.availability.category.transcriptSegment` | none |
| `ragConversation.availability.category.visitBrief` | none |
| `ragConversation.availability.category.visitQuestion` | none |
| `ragConversation.availability.category.visitQuestionRecord` | none |
| `ragConversation.availability.empty` | none |
| `ragConversation.availability.noKinds` | none |
| `ragConversation.availability.scope` | none |
| `ragConversation.availability.syncComplete` | none |
| `ragConversation.availability.syncRetryable` | none |
| `ragConversation.availability.syncUnknown` | none |
| `ragConversation.bubble.copy` | `apps/mobile/src/ragConversation/__tests__/ConversationDragDuringAppend.test.tsx` |
| `ragConversation.closeNotice` | `apps/mobile/src/routes/overview/OverviewFloatingProfileReply.test.tsx` |
| `ragConversation.composer.noticeDetails` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerPhotoAccessoryBudget.test.tsx` |
| `ragConversation.conversation.answerSaveFailed` | `apps/mobile/src/routes/overview/OverviewPossibilityRetryRouteRetirement.sqlite.test.tsx` |
| `ragConversation.conversation.answerSaveRetry` | none |
| `ragConversation.conversation.answerSaveSourceChanged` | `apps/mobile/src/routes/overview/OverviewPossibilitySaveSeparation.sqlite.test.tsx` |
| `ragConversation.conversation.answerSaveSourceUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationVisitClarification.sqlite.test.tsx` |
| `ragConversation.conversation.continuationAvailable` | none |
| `ragConversation.conversation.continuationExhausted` | none |
| `ragConversation.conversation.continuationGaps` | none |
| `ragConversation.conversation.continuationIncomplete` | none |
| `ragConversation.conversation.continuationNoMatch` | none |
| `ragConversation.conversation.continuationNoResults` | none |
| `ragConversation.conversation.deleteFailed` | `apps/mobile/src/routes/overview/OverviewErrorDescription.sqlite.test.tsx` |
| `ragConversation.conversation.healthSummary.dateRange` | `apps/mobile/src/memory/__tests__/HistoricalHealthSummaryBookmark.sqlite.test.tsx` |
| `ragConversation.conversation.healthSummary.prescriptionReview` | `apps/mobile/src/ragConversation/__tests__/HealthSummaryCard.test.tsx` |
| `ragConversation.conversation.healthSummary.saveFailed` | `apps/mobile/src/ragConversation/__tests__/HealthSummaryRenderBoundary.test.tsx` |
| `ragConversation.conversation.healthSummary.saveStatusUnknown` | `apps/mobile/src/routes/overview/OverviewSummaryPeriodSurfaces.test.tsx` |
| `ragConversation.conversation.healthSummary.sleepCountReview` | `apps/mobile/src/ragConversation/__tests__/HealthSummaryCard.test.tsx` |
| `ragConversation.conversation.healthSummary.sleepDurationReview` | `apps/mobile/src/ragConversation/__tests__/HealthSummaryCard.test.tsx` |
| `ragConversation.conversation.healthSummary.sourceChanged` | `apps/mobile/src/ragConversation/__tests__/HealthSummaryOverCorrectedSentence.sqlite.test.tsx` |
| `ragConversation.conversation.healthSummary.sourceUnavailable` | `apps/mobile/src/ragConversation/__tests__/HealthSummaryReadingLayout.test.tsx` |
| `ragConversation.conversation.healthSummary.stepCountReview` | `apps/mobile/src/ragConversation/__tests__/HealthSummaryCard.test.tsx` |
| `ragConversation.conversation.healthSummary.title` | `apps/mobile/src/ragConversation/__tests__/ArchivedSummaryAvailabilityMatrix.sqlite.test.tsx` |
| `ragConversation.conversation.historicalArtifactNotice` | none |
| `ragConversation.conversation.historyUnavailable` | `apps/mobile/src/ragConversation/__tests__/conversationUnavailableHistoryNotice.test.tsx` |
| `ragConversation.conversation.legacyToolUnavailable` | `apps/mobile/src/ragConversation/__tests__/conversationUnavailableHistoryNotice.test.tsx` |
| `ragConversation.conversation.linkEvidenceSource` | `apps/mobile/src/ragConversation/__tests__/ConversationMediaConsent.test.tsx` |
| `ragConversation.conversation.moreEvidence` | `apps/mobile/src/ragConversation/__tests__/ConversationSourcePillOutline.test.tsx` |
| `ragConversation.conversation.passageSource` | `apps/mobile/src/ragConversation/__tests__/ConversationPassageSources.test.tsx` |
| `ragConversation.conversation.passageSourceLabel` | `apps/mobile/src/ragConversation/__tests__/ConversationPassageSources.test.tsx` |
| `ragConversation.conversation.priorDialogueOmitted` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIAppNotice.integration.test.tsx` |
| `ragConversation.conversation.restoreFailed` | none |
| `ragConversation.conversation.retrySave` | `apps/mobile/src/ragConversation/__tests__/ConversationSaveRecovery.test.tsx` |
| `ragConversation.conversation.savedSummaryUnavailable` | none |
| `ragConversation.conversation.savedVisitQuestionsUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationArchivedVisitInline.sqlite.test.tsx` |
| `ragConversation.conversation.sourceOpenFailed` | `apps/mobile/src/ragConversation/__tests__/ConversationScreenCitations.test.tsx` |
| `ragConversation.conversation.toolActivitySaveFailed` | `apps/mobile/src/routes/overview/OverviewErrorDescription.sqlite.test.tsx` |
| `ragConversation.conversation.unsavedAnswersRemain` | none |
| `ragConversation.disclaimer` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerDynamicType.test.tsx` |
| `ragConversation.dismissError` | `apps/mobile/src/routes/overview/OverviewFloatingProfileReply.test.tsx` |
| `ragConversation.dismissFloatingReply` | `apps/mobile/src/routes/overview/OverviewFloatingProfileReply.test.tsx` |
| `ragConversation.failureAuthentication` | none |
| `ragConversation.failureBudget` | none |
| `ragConversation.failureCancelled` | `apps/mobile/src/ragConversation/__tests__/ConversationSelectedTemplateOwnership.test.tsx` |
| `ragConversation.failureConsentRequired` | `apps/mobile/src/routes/overview/OverviewPossibilityOptionalEvidence.sqlite.test.tsx` |
| `ragConversation.failureOutputLength` | `apps/mobile/src/ragConversation/__tests__/ConversationContextLimit.test.tsx` |
| `ragConversation.failureOverseasTransferUnselected` | `apps/mobile/src/ragConversation/__tests__/ConversationOverseasRowRefusal.sqlite.test.tsx` |
| `ragConversation.failurePossibilityConversationOnly` | `apps/mobile/src/aiFeatures/integration/__tests__/OverviewTypedPossibilityConversationOnly.sqlite.test.tsx` |
| `ragConversation.failureProviderCatalogRefresh` | none |
| `ragConversation.failureProviderConfiguration` | `apps/mobile/src/ragConversation/__tests__/ConversationNoProviderPreflight.test.tsx` |
| `ragConversation.failureProviderInternal` | `apps/mobile/src/ragConversation/__tests__/ConversationContextLimit.test.tsx` |
| `ragConversation.failureProviderRefused` | `apps/mobile/src/ragConversation/__tests__/ConversationRejectedOpeningHistoryJoin.sqlite.test.tsx` |
| `ragConversation.failureProviderResponseMalformed` | `apps/mobile/src/routes/overview/OverviewHealthPatternContent.test.tsx` |
| `ragConversation.failureProviderUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationVerifiedStream.sqlite.test.tsx` |
| `ragConversation.failureRateLimited` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFailureMessages.test.tsx` |
| `ragConversation.failureRequiredEvidenceTool` | none |
| `ragConversation.failureRetrieval` | `apps/mobile/src/ragConversation/__tests__/ConversationRejectedDraftPresentation.test.tsx` |
| `ragConversation.failureStaleEvidence` | `apps/mobile/src/ragConversation/__tests__/ConversationRejectedDraftPresentation.test.tsx` |
| `ragConversation.failureValidation` | `apps/mobile/src/ragConversation/__tests__/ConversationRejectedOpeningHistoryJoin.sqlite.test.tsx` |
| `ragConversation.failureVisitNoAppointment` | `apps/mobile/src/ragConversation/__tests__/ConversationStoredVisitSend.sqlite.test.tsx` |
| `ragConversation.failureVisitSavedUnavailable` | none |
| `ragConversation.file.invalidContent` | `apps/mobile/src/ragConversation/__tests__/FileLostDuringSend.sqlite.test.tsx` |
| `ragConversation.file.invalidSize` | `apps/mobile/src/ragConversation/__tests__/FileLostDuringSend.sqlite.test.tsx` |
| `ragConversation.file.localReaderBusy` | `apps/mobile/src/ragConversation/__tests__/FileLostDuringSend.sqlite.test.tsx` |
| `ragConversation.file.pdfLabel` | `apps/mobile/src/ragConversation/__tests__/ConversationLocalFileSourceShortRail.test.tsx` |
| `ragConversation.file.readSelected` | none |
| `ragConversation.file.remove` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `ragConversation.file.routeChanged` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `ragConversation.file.settingsConsentDisclosure` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentSingleTap.test.tsx` |
| `ragConversation.file.settingsConsentRequired` | `apps/mobile/src/ragConversation/__tests__/ConversationFileDraftWhitespace.test.tsx` |
| `ragConversation.file.settingsConsentTextDisclosure` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentSingleTap.test.tsx` |
| `ragConversation.file.sourceTextUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedFileSource.test.tsx` |
| `ragConversation.file.textLabel` | `apps/mobile/src/routes/overview/OverviewConversationPlainReply.test.tsx` |
| `ragConversation.file.unavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationFileDraftWhitespace.test.tsx` |
| `ragConversation.file.unsupportedFormat` | `apps/mobile/src/ragConversation/__tests__/ConversationFileAttachment.test.tsx` |
| `ragConversation.health.all` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.applied` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.appliedAll` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.attach` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.blocked` | none |
| `ragConversation.health.changed` | none |
| `ragConversation.health.clearChecked` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.count` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.custom` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.dateValue` | none |
| `ragConversation.health.description` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.empty` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.from` | `apps/mobile/src/ragConversation/__tests__/HealthRecordPicker.sqlite.test.tsx` |
| `ragConversation.health.invalidRange` | `apps/mobile/src/ragConversation/__tests__/HealthRecordPicker.sqlite.test.tsx` |
| `ragConversation.health.label` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.limit` | `apps/mobile/src/ragConversation/__tests__/ReturnedPhotosMeetAttachments.sqlite.test.tsx` |
| `ragConversation.health.month` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.notReady` | `apps/mobile/src/ragConversation/__tests__/HealthRecordPicker.sqlite.test.tsx` |
| `ragConversation.health.remove` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.title` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.to` | `apps/mobile/src/ragConversation/__tests__/HealthRecordPicker.sqlite.test.tsx` |
| `ragConversation.health.today` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.tooLarge` | none |
| `ragConversation.health.unavailable` | none |
| `ragConversation.health.week` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.health.year` | `apps/mobile/src/ragConversation/__tests__/HealthRecordDerivedHeartRate.sqlite.test.tsx` |
| `ragConversation.history.allShown` | `apps/mobile/src/ragConversation/__tests__/ConversationPagedJumpToLatest.test.tsx` |
| `ragConversation.history.deleteAction` | `apps/mobile/src/layout/__tests__/NativeMaterialSwipe.test.tsx` |
| `ragConversation.history.earlier` | `apps/mobile/src/ragConversation/__tests__/ConversationReadingRestore.test.tsx` |
| `ragConversation.history.loading` | `apps/mobile/src/ragConversation/__tests__/ConversationDisplayTiming.sqlite.test.tsx` |
| `ragConversation.history.previousConversation` | `apps/mobile/src/ragConversation/__tests__/ConversationEntryBoundary.test.tsx` |
| `ragConversation.history.restoreFailed` | `apps/mobile/src/ragConversation/__tests__/AppleWindowSavedHistoryRetry.sqlite.test.tsx` |
| `ragConversation.history.retry` | `apps/mobile/src/ragConversation/__tests__/ConversationInfiniteHistory.test.tsx` |
| `ragConversation.history.retryRestore` | `apps/mobile/src/ragConversation/__tests__/ConversationCanonicalRestoreRetry.sqlite.test.tsx` |
| `ragConversation.history.sessionStart` | `apps/mobile/src/ragConversation/__tests__/conversationDeletionIntegration.sqlite.test.tsx` |
| `ragConversation.history.unreadable` | `apps/mobile/src/ragConversation/__tests__/ConversationTimelineMark.test.tsx` |
| `ragConversation.insufficient` | `apps/mobile/src/ragConversation/__tests__/ConversationVerifiedStream.sqlite.test.tsx` |
| `ragConversation.jumpLatest` | `apps/mobile/src/ragConversation/__tests__/ConversationJumpLatestMotion.test.tsx` |
| `ragConversation.literature.explanationSourceMismatch` | none |
| `ragConversation.literature.historicalEvidence` | `apps/mobile/src/ragConversation/__tests__/ConversationCitedReplyReopen.sqlite.test.tsx` |
| `ragConversation.literature.historicalRankedEvidence` | `apps/mobile/src/aiFeatures/integration/__tests__/continueAfterRestart.sqlite.test.tsx` |
| `ragConversation.literature.recordSourceText` | `apps/mobile/src/ragConversation/__tests__/ConversationPassageSources.test.tsx` |
| `ragConversation.literature.requestEvidenceUnavailable` | none |
| `ragConversation.literature.statisticsSourceMismatch` | none |
| `ragConversation.loading` | `apps/mobile/src/ragConversation/__tests__/GeneratedPatternSend.sqlite.test.tsx` |
| `ragConversation.material.blocked` | none |
| `ragConversation.material.daily` | none |
| `ragConversation.material.empty` | `apps/mobile/src/ragConversation/__tests__/GeneratedPatternPicker.sqlite.test.tsx` |
| `ragConversation.material.possibilities` | none |
| `ragConversation.material.questions` | `apps/mobile/src/ragConversation/__tests__/GeneratedPatternPicker.sqlite.test.tsx` |
| `ragConversation.material.remove` | `apps/mobile/src/ragConversation/__tests__/ConversationReferenceDraft.test.tsx` |
| `ragConversation.material.select` | `apps/mobile/src/ragConversation/__tests__/GeneratedPatternPicker.sqlite.test.tsx` |
| `ragConversation.material.summary` | none |
| `ragConversation.material.unavailable` | `apps/mobile/src/ragConversation/__tests__/GeneratedPatternPicker.sqlite.test.tsx` |
| `ragConversation.mixed.directComparisonUnavailable` | `apps/mobile/src/ragConversation/__tests__/mixedEvidenceWorkflow.test.ts` |
| `ragConversation.mixed.literatureAndComparisonUnavailable` | `apps/mobile/src/ragConversation/__tests__/localClaimWorkflow.test.ts` |
| `ragConversation.mixed.recordComparisonUnavailable` | none |
| `ragConversation.newConversation` | none |
| `ragConversation.noEvidence` | `apps/mobile/src/ragConversation/__tests__/ConversationToolHistoryProjection.test.tsx` |
| `ragConversation.pendingPhotoPlaceholder` | `apps/mobile/src/ragConversation/__tests__/OverviewPendingPhotoFailure.sqlite.test.tsx` |
| `ragConversation.photo.cleanupFailed` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerPhotoAccessoryBudget.test.tsx` |
| `ragConversation.photo.closeFullScreen` | `apps/mobile/src/ragConversation/__tests__/ConversationSentPhoto.test.tsx` |
| `ragConversation.photo.consentApprove` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `ragConversation.photo.consentCancel` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `ragConversation.photo.consentDestination` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `ragConversation.photo.consentLocal` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `ragConversation.photo.consentRemote` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `ragConversation.photo.consentTitle` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoConsent.test.tsx` |
| `ragConversation.photo.empty` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoAttachment.test.tsx` |
| `ragConversation.photo.error` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoAttachment.test.tsx` |
| `ragConversation.photo.groupConsentOnly` | none |
| `ragConversation.photo.groupConsentPrompt` | none |
| `ragConversation.photo.groupConsentTitle` | none |
| `ragConversation.photo.groupSelectHint` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerLayout.test.tsx` |
| `ragConversation.photo.imageDisclosure` | none |
| `ragConversation.photo.imageInterrupted` | `apps/mobile/src/ragConversation/__tests__/ConversationSinglePhotoAcceptedLifetime.test.tsx` |
| `ragConversation.photo.imageInvalid` | `apps/mobile/src/ragConversation/__tests__/ConversationDirectPhotoGroup.test.tsx` |
| `ragConversation.photo.imageReplyNotSaved` | `apps/mobile/src/ragConversation/__tests__/ConversationMediaArchive.sqlite.test.tsx` |
| `ragConversation.photo.imageSettingsConsent` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentSingleTap.test.tsx` |
| `ragConversation.photo.imageSettingsRequired` | `apps/mobile/src/ragConversation/__tests__/ConversationDirectPhotoComposer.test.tsx` |
| `ragConversation.photo.imageUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationDirectPhotoSizeRefusal.test.tsx` |
| `ragConversation.photo.imageUnsupported` | `apps/mobile/src/ragConversation/__tests__/ConversationDirectPhotoComposer.test.tsx` |
| `ragConversation.photo.message` | none |
| `ragConversation.photo.openFullScreen` | `apps/mobile/src/ragConversation/__tests__/ConversationSentPhoto.test.tsx` |
| `ragConversation.photo.pickerUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationFileSendRouteNotice.test.tsx` |
| `ragConversation.photo.positioned` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoPositionAccessibility.test.tsx` |
| `ragConversation.photo.preparing` | none |
| `ragConversation.photo.preview` | `apps/mobile/src/ragConversation/__tests__/ConversationSentPhoto.test.tsx` |
| `ragConversation.photo.protection` | none |
| `ragConversation.photo.remove` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoOnlyComposer.test.tsx` |
| `ragConversation.photo.retryCleanup` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerPhotoAccessoryBudget.test.tsx` |
| `ragConversation.photo.select` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerLayout.test.tsx` |
| `ragConversation.photo.selectHint` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoOnlyComposer.test.tsx` |
| `ragConversation.photo.transferring` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoOnlyComposer.test.tsx` |
| `ragConversation.photo.unavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationPhotoOnlyComposer.test.tsx` |
| `ragConversation.photo.unsupported` | none |
| `ragConversation.placeholder` | `apps/mobile/src/routes/overview/OverviewComposerReadingViewport.test.tsx` |
| `ragConversation.possibility.consultedSources` | `apps/mobile/src/generatedReports/__tests__/PossibilityConsultedSources.sqlite.test.tsx` |
| `ragConversation.possibilityAdministrativeCitation` | none |
| `ragConversation.possibilityBoundEvidence` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `ragConversation.possibilityBoundIntake` | none |
| `ragConversation.possibilityBoundMeasurement` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `ragConversation.possibilityBoundNoFinding` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `ragConversation.possibilityBoundSymptom` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `ragConversation.possibilityBoundSymptomRecorded` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `ragConversation.possibilityBoundUnknowns` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `ragConversation.possibilityBoundVisit` | none |
| `ragConversation.possibilityBoundVisitNote` | none |
| `ragConversation.possibilityClinicalClarification` | none |
| `ragConversation.possibilityContextLimit` | `apps/mobile/src/ragConversation/__tests__/ConversationProviderSizeRefusal.test.tsx` |
| `ragConversation.possibilityNewRequestFailedNotice` | `apps/mobile/src/routes/overview/OverviewPossibilityErrorOwnership.sqlite.test.tsx` |
| `ragConversation.possibilityPhotoUnavailable` | none |
| `ragConversation.possibilitySparseMeasurementQuestion` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `ragConversation.possibilitySparseSymptomQuestion` | `apps/mobile/src/routes/overview/OverviewConsultedPossibilityWire.sqlite.test.tsx` |
| `ragConversation.possibilityUnverifiedIntake` | none |
| `ragConversation.preflight.failed` | `apps/mobile/src/ragConversation/__tests__/ConversationDirectPhotoDraftLifecycle.test.tsx` |
| `ragConversation.preflight.preparing` | none |
| `ragConversation.previewSaveFailed` | none |
| `ragConversation.progressAnswer` | `apps/mobile/src/ragConversation/__tests__/ConversationWorkspace.test.tsx` |
| `ragConversation.progressCancelled` | `apps/mobile/src/ragConversation/__tests__/ConversationA2UIFrameSequence.integration.test.tsx` |
| `ragConversation.progressEvidenceCancelled` | none |
| `ragConversation.progressEvidenceComplete` | none |
| `ragConversation.progressEvidenceFailed` | none |
| `ragConversation.progressExternalSearch` | none |
| `ragConversation.progressInterrupted` | none |
| `ragConversation.progressLocalSearch` | none |
| `ragConversation.progressResearch` | none |
| `ragConversation.progressRevisedAnswer` | none |
| `ragConversation.recording.close` | `apps/mobile/src/ragConversation/__tests__/ConversationReferencePickerSheet.test.tsx` |
| `ragConversation.recording.empty` | `apps/mobile/src/ragConversation/__tests__/ConversationReferencePickerGrip.test.tsx` |
| `ragConversation.recording.more` | none |
| `ragConversation.recording.remove` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerAttachmentOwnership.test.tsx` |
| `ragConversation.recording.retry` | none |
| `ragConversation.recording.select` | `apps/mobile/src/ragConversation/__tests__/ConversationReferencePickerGrip.test.tsx` |
| `ragConversation.recording.selectHelp` | `apps/mobile/src/ragConversation/__tests__/ConversationReferencePickerGrip.test.tsx` |
| `ragConversation.recording.unavailable` | none |
| `ragConversation.recording.unnamed` | `apps/mobile/src/ragConversation/__tests__/ConversationComposerAttachmentOwnership.test.tsx` |
| `ragConversation.recording.unsupported` | none |
| `ragConversation.send` | `apps/mobile/src/routes/overview/OverviewComposerReadingViewport.test.tsx` |
| `ragConversation.sessions` | `apps/mobile/src/ragConversation/__tests__/ConversationHeaderScrolling.test.tsx` |
| `ragConversation.source` | none |
| `ragConversation.sourceKind.healthRecord` | `apps/mobile/src/ragConversation/__tests__/ConversationMediaConsent.test.tsx` |
| `ragConversation.sourceKind.previousAiOutput` | none |
| `ragConversation.speakerUser` | `apps/mobile/src/ragConversation/__tests__/ObservedVoiceQuoteSelection.sqlite.test.tsx` |
| `ragConversation.title` | `apps/mobile/src/routes/__tests__/RecordsConversationToolQueue.sqlite.test.tsx` |
| `ragConversation.tool.collapseHint` | `apps/mobile/src/ragConversation/__tests__/ConversationEvidenceSpacing.test.tsx` |
| `ragConversation.tool.expandHint` | `apps/mobile/src/ragConversation/__tests__/EmptyAssistantBubble.test.tsx` |
| `ragConversation.tool.group` | `apps/mobile/src/ragConversation/__tests__/ConversationWorkspaceProgress.test.tsx` |
| `ragConversation.tool.input` | `apps/mobile/src/ragConversation/__tests__/ConversationEvidenceSpacing.test.tsx` |
| `ragConversation.tool.name.conversations` | none |
| `ragConversation.tool.name.health` | `apps/mobile/src/ragConversation/__tests__/ConversationShownAnswerInterruption.sqlite.test.tsx` |
| `ragConversation.tool.name.literature` | `apps/mobile/src/ragConversation/__tests__/ConversationExternalToolLabels.test.tsx` |
| `ragConversation.tool.name.memory` | `apps/mobile/src/agent/visitQuestions/__tests__/savedVisitLegacySources.sqlite.test.tsx` |
| `ragConversation.tool.name.memorySource` | none |
| `ragConversation.tool.name.recordSource` | none |
| `ragConversation.tool.name.recordingTranscript` | none |
| `ragConversation.tool.name.records` | `apps/mobile/src/agent/visitQuestions/__tests__/savedVisitLegacySources.sqlite.test.tsx` |
| `ragConversation.tool.name.research` | none |
| `ragConversation.tool.name.saveHistory` | `apps/mobile/src/ragConversation/__tests__/spokenSavesInApp.sqlite.test.tsx` |
| `ragConversation.tool.name.summaries` | none |
| `ragConversation.tool.name.unknown` | `apps/mobile/src/ragConversation/__tests__/EmptyAssistantBubble.test.tsx` |
| `ragConversation.tool.name.web` | `apps/mobile/src/ragConversation/__tests__/ConversationExternalToolLabels.test.tsx` |
| `ragConversation.tool.openSource` | `apps/mobile/src/ragConversation/__tests__/PublicToolSourceSheet.test.tsx` |
| `ragConversation.tool.openWebSource` | `apps/mobile/src/ragConversation/__tests__/PublicToolSourceShortModal.test.tsx` |
| `ragConversation.tool.result` | `apps/mobile/src/ragConversation/__tests__/ConversationEvidenceSpacing.test.tsx` |
| `ragConversation.tool.resultCount` | `apps/mobile/src/ragConversation/__tests__/ConversationEvidenceSpacing.test.tsx` |
| `ragConversation.tool.resultUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationExternalToolLabels.test.tsx` |
| `ragConversation.tool.sourceKind.europePmc` | `apps/mobile/src/ragConversation/__tests__/PublicToolSourceSheet.test.tsx` |
| `ragConversation.tool.sourceKind.externalMedical` | `apps/mobile/src/ragConversation/__tests__/PublicToolSourceSheet.test.tsx` |
| `ragConversation.tool.sourceKind.generatedArtifact` | none |
| `ragConversation.tool.sourceKind.personalRecord` | `apps/mobile/src/aiFeatures/integration/__tests__/PersonalSourceSheetRail.test.tsx` |
| `ragConversation.tool.sourceKind.publicWeb` | `apps/mobile/src/ragConversation/__tests__/PublicToolSourceSheet.test.tsx` |
| `ragConversation.tool.sourceKind.reviewedMemory` | `apps/mobile/src/agent/visitQuestions/__tests__/savedVisitLegacySources.sqlite.test.tsx` |
| `ragConversation.tool.sourceUnavailable` | `apps/mobile/src/ragConversation/__tests__/PublicToolSourceSheet.test.tsx` |
| `ragConversation.tool.sources` | `apps/mobile/src/layout/__tests__/ModalRailCapacity.test.tsx` |
| `ragConversation.tool.sourcesUnavailable` | `apps/mobile/src/ragConversation/__tests__/ConversationToolEventStates.test.tsx` |
| `ragConversation.tool.status.cancelled` | `apps/mobile/src/ragConversation/__tests__/ConversationToolEventStates.test.tsx` |
| `ragConversation.tool.status.completed` | `apps/mobile/src/ragConversation/__tests__/EmptyAssistantBubble.test.tsx` |
| `ragConversation.tool.status.failed` | `apps/mobile/src/ragConversation/__tests__/ConversationWorkspaceProgress.test.tsx` |
| `ragConversation.tool.status.interrupted` | `apps/mobile/src/ragConversation/__tests__/ConversationWorkspaceProgress.test.tsx` |
| `ragConversation.tool.status.started` | `apps/mobile/src/ragConversation/__tests__/ConversationToolEventStates.test.tsx` |
| `ragConversation.tool.verifyingSource` | `apps/mobile/src/ragConversation/__tests__/PublicToolSourceShortModal.test.tsx` |
| `ragConversation.unavailable` | `apps/mobile/src/routes/overview/OverviewPossibilityErrorOwnership.sqlite.test.tsx` |
| `ragConversation.unreadSource.externalMedical` | `apps/mobile/src/ragConversation/__tests__/ConversationPossibilityOptionalLiterature.sqlite.test.tsx` |
| `ragConversation.unreadSource.generatedArtifact` | none |
| `ragConversation.unreadSource.memoryPartlyExcluded` | none |
| `ragConversation.unreadSource.notice` | `apps/mobile/src/ragConversation/__tests__/ConversationPossibilityOptionalLiterature.sqlite.test.tsx` |
| `ragConversation.unreadSource.overviewMetric` | none |
| `ragConversation.unreadSource.personalRecord` | none |
| `ragConversation.unreadSource.reviewedMemory` | `apps/mobile/src/memory/__tests__/savedMemoryTexts.test.tsx` |
| `ragConversation.voice.authorizing` | `apps/mobile/__tests__/liveVoiceGeometryLaunchSettings.test.tsx` |
| `ragConversation.voice.callTitle` | none |
| `ragConversation.voice.cleaning` | `apps/mobile/src/voiceConversation/__tests__/LiveCommonConversationGraph.sqlite.test.tsx` |
| `ragConversation.voice.consentAccept` | none |
| `ragConversation.voice.consentCancel` | none |
| `ragConversation.voice.consentMessage` | none |
| `ragConversation.voice.consentTitle` | none |
| `ragConversation.voice.endCall` | `apps/mobile/src/ragConversation/__tests__/ConversationVoiceEndMarker.test.tsx` |
| `ragConversation.voice.endedDuration` | `apps/mobile/src/ragConversation/__tests__/ConversationVoiceEndMarker.test.tsx` |
| `ragConversation.voice.error` | `apps/mobile/src/voiceConversation/__tests__/LiveNativeCommonOwnerLifecycle.sqlite.test.tsx` |
| `ragConversation.voice.finish` | `apps/mobile/__tests__/voiceCallProbe.test.tsx` |
| `ragConversation.voice.hideObservedCaptions` | `apps/mobile/src/ragConversation/__tests__/ConversationObservedVoiceQuote.test.tsx` |
| `ragConversation.voice.interrupt` | `apps/mobile/src/voiceConversation/__tests__/VoiceConversationScreen.test.tsx` |
| `ragConversation.voice.listening` | `apps/mobile/src/voiceConversation/__tests__/ConversationVoiceEntry.test.tsx` |
| `ragConversation.voice.listeningAutomatically` | `apps/mobile/__tests__/LiveVoiceStatusSpeechProbe.test.tsx` |
| `ragConversation.voice.loadingObservedCaptions` | `apps/mobile/src/ragConversation/__tests__/ConversationObservedVoiceQuote.test.tsx` |
| `ragConversation.voice.localPipeline` | `apps/mobile/__tests__/voiceCallProbe.test.tsx` |
| `ragConversation.voice.mute` | `apps/mobile/__tests__/LiveVoiceStatusSpeechProbe.test.tsx` |
| `ragConversation.voice.muted` | `apps/mobile/src/voiceConversation/__tests__/LiveVoiceCallLayout.test.tsx` |
| `ragConversation.voice.observedAssistant` | none |
| `ragConversation.voice.observedCaptionsNotice` | `apps/mobile/src/ragConversation/__tests__/ConversationObservedVoiceQuote.test.tsx` |
| `ragConversation.voice.observedCaptionsTruncated` | `apps/mobile/src/ragConversation/__tests__/ConversationObservedVoiceQuote.test.tsx` |
| `ragConversation.voice.observedUser` | `apps/mobile/src/ragConversation/__tests__/ConversationObservedVoiceQuote.test.tsx` |
| `ragConversation.voice.photo` | none |
| `ragConversation.voice.processing` | `apps/mobile/src/voiceConversation/__tests__/LiveNativeChallengeRetirement.sqlite.test.tsx` |
| `ragConversation.voice.resume` | `apps/mobile/src/voiceConversation/__tests__/LiveVoiceCallLayout.test.tsx` |
| `ragConversation.voice.retry` | `apps/mobile/src/voiceConversation/__tests__/boundLiveVoiceTransport.test.tsx` |
| `ragConversation.voice.settingsConsentRequired` | `apps/mobile/src/voiceConversation/__tests__/boundLiveVoiceTransport.test.tsx` |
| `ragConversation.voice.showObservedCaptions` | `apps/mobile/src/ragConversation/__tests__/ConversationObservedVoiceQuote.test.tsx` |
| `ragConversation.voice.speaking` | `apps/mobile/src/voiceConversation/__tests__/LiveNativeChallengeRetirement.sqlite.test.tsx` |
| `ragConversation.voice.start` | `apps/mobile/src/voiceConversation/__tests__/AppleWindowLocalVoiceEntry.test.tsx` |
| `ragConversation.voice.stop` | none |
| `ragConversation.voice.unavailableObservedCaptions` | `apps/mobile/src/ragConversation/__tests__/ConversationTimelineMark.test.tsx` |
| `ragConversation.voice.unsavedClose` | `apps/mobile/src/voiceConversation/__tests__/LiveSpokenSaveRefusals.sqlite.test.tsx` |
| `ragConversation.voice.unsavedMessage` | `apps/mobile/src/voiceConversation/__tests__/LiveSpokenSaveRefusals.sqlite.test.tsx` |
| `ragConversation.voice.unsavedTitle` | `apps/mobile/src/voiceConversation/__tests__/LiveSpokenSaveRefusals.sqlite.test.tsx` |
| `ragConversation.workspace.activity` | `apps/mobile/src/layout/__tests__/TitleBlurSurface.test.tsx` |
| `ragConversation.workspace.empty` | `apps/mobile/src/layout/__tests__/TitleBlurSurface.test.tsx` |
| `realtimeDisplay.agree` | none |
| `realtimeDisplay.cancel` | none |
| `realtimeDisplay.consentBody` | none |
| `realtimeDisplay.consentTitle` | none |
| `realtimeDisplay.deviceTitle` | `apps/mobile/__tests__/voiceCallProbe.test.tsx` |
| `realtimeDisplay.listening` | none |
| `realtimeDisplay.pipeline` | none |
| `realtimeDisplay.realtimeTitle` | `apps/mobile/__tests__/LiveVoiceStatusSpeechProbe.test.tsx` |
| `realtimeDisplay.user` | `apps/mobile/src/voiceConversation/__tests__/voiceTranscriptFollow.test.tsx` |
| `realtimeToolConsent.allow` | none |
| `realtimeToolConsent.cancel` | none |
| `realtimeToolConsent.correction` | none |
| `realtimeToolConsent.effects` | none |
| `realtimeToolConsent.enable` | none |
| `realtimeToolConsent.explanation` | none |
| `realtimeToolConsent.liveReadAllHistory` | none |
| `realtimeToolConsent.liveReadBoundary` | none |
| `realtimeToolConsent.liveReadLabel` | none |
| `realtimeToolConsent.liveReadTitle` | none |
| `realtimeToolConsent.liveResultLabel` | none |
| `realtimeToolConsent.liveResultTitle` | none |
| `realtimeToolConsent.liveSessionAllow` | none |
| `realtimeToolConsent.liveSessionAudioOnly` | none |
| `realtimeToolConsent.liveSessionBoundary` | none |
| `realtimeToolConsent.liveSessionLabel` | none |
| `realtimeToolConsent.liveSessionTitle` | none |
| `realtimeToolConsent.model` | none |
| `realtimeToolConsent.recipient` | none |
| `realtimeToolConsent.recognized` | none |
| `realtimeToolConsent.resultBoundary` | none |
| `realtimeToolConsent.resultInformation` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `realtimeToolConsent.resultPurpose` | `apps/mobile/src/agent/execution/__tests__/RealtimeResultDisclosure.test.tsx` |
| `realtimeToolConsent.returnToCall` | none |
| `realtimeToolConsent.title` | none |
| `recording.afterSave` | none |
| `recording.closedTakeHint` | `apps/mobile/src/recording/__tests__/backupEligibleRecordingRetry.test.tsx` |
| `recording.consent.acknowledgement` | `apps/mobile/src/recording/__tests__/RecordingConsentControl.test.tsx` |
| `recording.consent.checked` | `apps/mobile/src/recording/__tests__/RecordingConsentControl.test.tsx` |
| `recording.consent.description` | none |
| `recording.consent.unchecked` | `apps/mobile/src/recording/__tests__/RecordingConsentControl.test.tsx` |
| `recording.detail.aiTitle` | none |
| `recording.detail.aiTitleSave` | `apps/mobile/src/recording/__tests__/RecordingTitleAction.test.tsx` |
| `recording.detail.aiTitleUnavailable` | none |
| `recording.detail.analysisActions` | `apps/mobile/src/recording/__tests__/RecordingTitleAction.test.tsx` |
| `recording.detail.analysisActionsHint` | `apps/mobile/src/recording/__tests__/RecordingTitleAction.test.tsx` |
| `recording.detail.notFound` | `apps/mobile/src/routes/__tests__/RecentRecordingDetailRefresh.test.tsx` |
| `recording.detail.protected` | none |
| `recording.detail.refreshUnavailable` | `apps/mobile/src/routes/__tests__/RecentRecordingDetailRefresh.test.tsx` |
| `recording.duration` | `apps/mobile/src/recording/__tests__/RecordingLibraryScrollContract.test.tsx` |
| `recording.errors.consent` | none |
| `recording.errors.fileProtection` | `apps/mobile/src/recording/__tests__/RecordingScreen.test.tsx` |
| `recording.errors.generic` | `apps/mobile/src/recording/__tests__/backupEligibleRecordingRetry.test.tsx` |
| `recording.errors.microphonePermission` | none |
| `recording.errors.sourceSave` | `apps/mobile/src/recording/__tests__/backupEligibleRecordingRetry.test.tsx` |
| `recording.export.audio` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.export.audioDescription` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.export.audioHint` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.export.description` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.export.emptyTranscript` | `apps/mobile/src/recording/__tests__/RecordingExportAudioFailure.test.tsx` |
| `recording.export.error.cleanup` | `apps/mobile/src/recording/__tests__/RecordingExportCleanupError.test.tsx` |
| `recording.export.error.emptyTranscript` | `apps/mobile/src/recording/__tests__/RecordingExportPanel.test.tsx` |
| `recording.export.error.load` | `apps/mobile/src/recording/__tests__/RecordingExportPanel.test.tsx` |
| `recording.export.error.missingAudio` | `apps/mobile/src/recording/__tests__/RecordingExportPanel.test.tsx` |
| `recording.export.error.share` | `apps/mobile/src/recording/__tests__/RecordingExportAudioFailure.test.tsx` |
| `recording.export.menuHint` | `apps/mobile/src/recording/__tests__/RecordingExportPanelSelection.test.tsx` |
| `recording.export.privacyNote` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.export.status.cancelled` | `apps/mobile/src/recording/__tests__/RecordingExportCleanupError.test.tsx` |
| `recording.export.status.completed` | `apps/mobile/src/recording/__tests__/RecordingExportPanelSelection.test.tsx` |
| `recording.export.title` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.export.transcript` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.export.transcriptDescription` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.export.transcriptHint` | `apps/mobile/src/recording/__tests__/RecordingExportPanelAccessibility.test.tsx` |
| `recording.guidanceDetails` | `apps/mobile/src/recording/__tests__/RecordingLibraryScrollContract.test.tsx` |
| `recording.id` | none |
| `recording.library.cancel` | `apps/mobile/src/recording/__tests__/RecordingTitleAction.test.tsx` |
| `recording.library.cleanupPending` | `apps/mobile/src/recording/__tests__/RecordingLibraryReadOwnership.test.tsx` |
| `recording.library.closeDetails` | `apps/mobile/src/recording/__tests__/RecordingControlsExportSelection.test.tsx` |
| `recording.library.confirmDelete` | `apps/mobile/src/recording/__tests__/SavedRecordingDeleteAction.test.tsx` |
| `recording.library.confirmMessage` | none |
| `recording.library.confirmTitle` | none |
| `recording.library.delete` | `apps/mobile/src/recording/__tests__/SavedRecordingDeleteAction.test.tsx` |
| `recording.library.deleteError` | `apps/mobile/src/routes/__tests__/RecentStoppedDeletion.test.tsx` |
| `recording.library.deleteHint` | `apps/mobile/src/recording/__tests__/SavedRecordingDeleteAction.test.tsx` |
| `recording.library.deleting` | `apps/mobile/src/recording/__tests__/RecordingDeletionTrace.test.tsx` |
| `recording.library.description` | `apps/mobile/src/recording/__tests__/RecordingRouteActions.test.tsx` |
| `recording.library.details` | none |
| `recording.library.durationUnavailable` | `apps/mobile/src/recording/__tests__/RecordingPlaybackControls.test.tsx` |
| `recording.library.empty` | `apps/mobile/src/recording/__tests__/RecordingLibraryCommittedDetailRead.sqlite.test.tsx` |
| `recording.library.loadError` | `apps/mobile/src/recording/__tests__/RecordingRouteActions.test.tsx` |
| `recording.library.loading` | `apps/mobile/src/recording/__tests__/recordingTitleGeneration.sqlite.test.ts` |
| `recording.library.openDetailsHint` | `apps/mobile/src/recording/__tests__/recordingTitleGeneration.sqlite.test.ts` |
| `recording.library.partialDelete` | `apps/mobile/src/recording/__tests__/RecordingPartialDeletion.test.tsx` |
| `recording.library.playAudio` | `apps/mobile/src/recording/__tests__/routeRecordingPlayback.test.tsx` |
| `recording.library.playAudioHint` | `apps/mobile/src/recording/__tests__/recordingTitleGeneration.sqlite.test.ts` |
| `recording.library.playbackError` | none |
| `recording.library.playbackInterrupted` | none |
| `recording.library.playbackInvalid` | none |
| `recording.library.playbackMissing` | `apps/mobile/src/recording/__tests__/RecordingPlaybackControls.test.tsx` |
| `recording.library.playingAudio` | `apps/mobile/src/recording/__tests__/routeRecordingPlayback.test.tsx` |
| `recording.library.seekAudio` | `apps/mobile/src/recording/__tests__/RecordingPlaybackSeek.test.tsx` |
| `recording.library.share` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportShareSurface.sqlite.test.tsx` |
| `recording.library.stopAudio` | `apps/mobile/src/recording/__tests__/routeRecordingPlayback.test.tsx` |
| `recording.library.title` | `apps/mobile/src/ragConversation/__tests__/ConversationReferencePickerGrip.test.tsx` |
| `recording.library.transcriptNotStarted` | `apps/mobile/src/recording/__tests__/RecordingLibraryCommittedDetailRead.sqlite.test.tsx` |
| `recording.library.transcriptStatusUnavailable` | `apps/mobile/src/recording/__tests__/RecordingLibraryNavigation.test.tsx` |
| `recording.library.untitled` | `apps/mobile/src/recording/__tests__/RecordingLibrarySwipe.test.tsx` |
| `recording.listening` | none |
| `recording.localOnly` | none |
| `recording.microphone.pausedHint` | none |
| `recording.microphone.stopHint` | none |
| `recording.newTake` | `apps/mobile/src/recording/__tests__/RecordingTopActionLine.test.tsx` |
| `recording.pause` | none |
| `recording.pauseAccessibility` | `apps/mobile/src/recording/__tests__/RecordingAdaptiveLayout.test.tsx` |
| `recording.probe.failAfterFile` | `apps/mobile/src/recording/__tests__/RecordingProbeScreen.test.tsx` |
| `recording.probe.failBeforeFile` | `apps/mobile/src/recording/__tests__/RecordingProbeScreen.test.tsx` |
| `recording.probe.interruptionBegan` | `apps/mobile/src/recording/__tests__/RecordingScreenProbe.test.tsx` |
| `recording.probe.interruptionEnded` | `apps/mobile/src/recording/__tests__/RecordingScreenProbe.test.tsx` |
| `recording.probe.synthetic` | `apps/mobile/src/recording/__tests__/RecordingProbeScreen.test.tsx` |
| `recording.readyHint` | none |
| `recording.resume` | `apps/mobile/src/recording/__tests__/RecordingScreenProbe.test.tsx` |
| `recording.retrySave` | `apps/mobile/src/recording/__tests__/RecordingFailedVisitBinding.test.tsx` |
| `recording.saveAction` | none |
| `recording.saved` | `apps/mobile/src/recording/__tests__/RecordingTopActionLine.test.tsx` |
| `recording.sourcePending` | `apps/mobile/src/recording/__tests__/RecordingFailedVisitBinding.test.tsx` |
| `recording.start` | `apps/mobile/src/recording/__tests__/RecordingRouteActions.test.tsx` |
| `recording.status.completed` | `apps/mobile/src/recording/__tests__/RecordingProbeScreen.test.tsx` |
| `recording.status.idle` | `apps/mobile/src/recording/__tests__/RecordingLibraryScrollContract.test.tsx` |
| `recording.status.interrupted` | `apps/mobile/src/recording/__tests__/RecordingScreenProbe.test.tsx` |
| `recording.status.paused` | `apps/mobile/src/recording/__tests__/RecordingCaptureContinuity.test.tsx` |
| `recording.status.pendingSave` | `apps/mobile/src/recording/__tests__/backupEligibleRecordingRetry.test.tsx` |
| `recording.status.recording` | `apps/mobile/src/recording/__tests__/RecordingAdaptiveLayout.test.tsx` |
| `recording.stop` | `apps/mobile/src/recording/__tests__/RecordingAdaptiveLayout.test.tsx` |
| `recording.subtitle` | none |
| `recording.title` | `apps/mobile/src/recording/__tests__/RecordingRouteActions.test.tsx` |
| `recording.transcript.autoFailed` | `apps/mobile/src/recording/__tests__/RecordingTranscriptionFeedback.test.tsx` |
| `recording.transcript.autoProgress` | `apps/mobile/src/transcription/__tests__/TranscriptRecovery.test.tsx` |
| `recording.transcript.cancel` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.collapseSegment` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.correctionNotice` | none |
| `recording.transcript.create` | `apps/mobile/src/transcription/__tests__/TranscriptRecovery.test.tsx` |
| `recording.transcript.creating` | none |
| `recording.transcript.description` | `apps/mobile/src/transcription/__tests__/TranscriptReviewSummary.test.tsx` |
| `recording.transcript.detailTitle` | `apps/mobile/src/routes/__tests__/RecordingReviewSegmentPlayback.test.tsx` |
| `recording.transcript.edit` | `apps/mobile/src/routes/__tests__/RecordingReviewSegmentPlayback.test.tsx` |
| `recording.transcript.empty` | `apps/mobile/src/transcription/__tests__/TranscriptRecovery.test.tsx` |
| `recording.transcript.engine` | none |
| `recording.transcript.error.correct` | none |
| `recording.transcript.error.create` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.error.load` | `apps/mobile/src/recording/__tests__/RecordingLibraryPresentation.test.tsx` |
| `recording.transcript.error.play` | `apps/mobile/src/routes/__tests__/RecordingReviewSegmentPlayback.test.tsx` |
| `recording.transcript.expandSegment` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.history` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.input.label` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.loading` | `apps/mobile/src/transcription/__tests__/TranscriptRecovery.test.tsx` |
| `recording.transcript.localOnly` | `apps/mobile/src/transcription/__tests__/TranscriptRecovery.test.tsx` |
| `recording.transcript.modelHelp` | none |
| `recording.transcript.noRecording` | `apps/mobile/src/encounterReview/__tests__/OpenAiResponsesLongRecordingGrant.sqlite.test.tsx` |
| `recording.transcript.noSpeechHelp` | `apps/mobile/src/recording/__tests__/RecordingTranscriptionFeedback.test.tsx` |
| `recording.transcript.origin.machine` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.origin.userCorrection` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.permissionHelp` | `apps/mobile/src/transcription/__tests__/TranscriptRecovery.test.tsx` |
| `recording.transcript.play` | `apps/mobile/src/routes/__tests__/RecordingReviewSegmentPlayback.test.tsx` |
| `recording.transcript.playing` | none |
| `recording.transcript.range` | none |
| `recording.transcript.recordingSource` | none |
| `recording.transcript.retry` | `apps/mobile/src/recording/__tests__/RecordingTranscriptionFeedback.test.tsx` |
| `recording.transcript.review.needsReview` | `apps/mobile/src/transcription/__tests__/TranscriptReviewSummary.test.tsx` |
| `recording.transcript.review.reviewed` | `apps/mobile/src/transcription/__tests__/TranscriptReviewSummary.test.tsx` |
| `recording.transcript.review.unreviewed` | none |
| `recording.transcript.runtime` | none |
| `recording.transcript.save` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.savedTranscript` | `apps/mobile/src/transcription/__tests__/TranscriptReviewSummary.test.tsx` |
| `recording.transcript.staleArtifacts` | `apps/mobile/src/transcription/__tests__/TranscriptEvidencePanel.test.tsx` |
| `recording.transcript.timeoutHelp` | none |
| `recording.transcript.title` | `apps/mobile/src/transcription/__tests__/TranscriptRecovery.test.tsx` |
| `recording.transcript.unsupportedHelp` | none |
| `recording.transcript.verification.clinicianNotRecorded` | `apps/mobile/src/routes/__tests__/RecordingReviewSegmentPlayback.test.tsx` |
| `recording.visitPicker.disconnect` | none |
| `recording.visitPicker.heading` | none |
| `recording.visitPicker.loadError` | none |
| `recording.visitPicker.visitFallback` | none |
| `recording.visitPicker.visitTitle` | none |
| `recordingExport.corrected` | none |
| `recordingExport.includesCorrection` | none |
| `recordingExport.original` | none |
| `recordingExport.startedAt` | none |
| `recordingExport.title` | none |
| `recordingExport.version` | none |
| `records.conversationMaterials` | none |
| `records.conversationMemorySummary` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `records.generatedConversationMaterials` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportCatalogReturn.test.tsx` |
| `records.generatedConversationMaterialsSummary` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `records.healthRecords` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `records.import` | none |
| `records.importFiles` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `records.importHeading` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `records.importPhotos` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `records.myMaterials` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `records.newRecording` | none |
| `records.openHealthLibrary` | none |
| `records.recent.collapse` | none |
| `records.recent.empty` | `apps/mobile/src/routes/__tests__/RecordsRecentSourceState.test.tsx` |
| `records.recent.loadError` | `apps/mobile/src/routes/__tests__/RecordsRecentRefreshOwner.test.tsx` |
| `records.recent.loading` | `apps/mobile/src/routes/__tests__/RecordsRecentRefreshOwner.test.tsx` |
| `records.recent.loadingMore` | `apps/mobile/src/routes/__tests__/RecordsRecentRefreshOwner.test.tsx` |
| `records.recent.medicalDocument` | `apps/mobile/src/routes/__tests__/RecentStoppedDeletion.test.tsx` |
| `records.recent.moreNotLoaded` | `apps/mobile/src/routes/__tests__/IndexedRecentSources.test.tsx` |
| `records.recent.savedMaterialLoadError` | `apps/mobile/src/routes/__tests__/RecordsRecentRefreshOwner.test.tsx` |
| `records.recent.savedMaterialsTitle` | `apps/mobile/src/routes/__tests__/RecordsRecentRefreshOwner.test.tsx` |
| `records.recent.today` | `apps/mobile/src/routes/__tests__/RecordsRecentSources.test.tsx` |
| `records.recent.unknownDate` | none |
| `records.recent.yesterday` | `apps/mobile/src/routes/__tests__/RecordsRecentSources.test.tsx` |
| `records.recordings` | none |
| `records.savedRecordingsSummary` | `apps/mobile/src/routes/__tests__/RecordsMaterialLauncher.test.tsx` |
| `records.title` | `apps/mobile/src/routes/__tests__/RecordsHubBanner.test.tsx` |
| `replyNotification.missingBody` | none |
| `replyNotification.missingTitle` | none |
| `restore.cellular.body` | none |
| `restore.cellular.cancel` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGateGuidance.test.tsx` |
| `restore.cellular.confirm` | none |
| `restore.cellular.title` | none |
| `restore.checkFailed.body` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.checkFailed.retry` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.checkFailed.startFresh` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.checkFailed.title` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.checking` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.checking.startFresh` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.checkingHint` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGateGuidance.test.tsx` |
| `restore.checkingSlow` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.failed.body` | `apps/mobile/src/assistantAppearance/__tests__/StartupDefaultStoredDataRestore.test.tsx` |
| `restore.failed.damaged` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.failed.databasePresent` | `apps/mobile/src/assistantAppearance/__tests__/StartupDefaultStoredDataRestore.test.tsx` |
| `restore.failed.deviceStorage` | none |
| `restore.failed.icloudRestricted` | none |
| `restore.failed.icloudSignedOut` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.failed.keyUnavailable` | none |
| `restore.failed.network` | none |
| `restore.failed.newerSchema` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.failed.noBackup` | none |
| `restore.failed.retry` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.failed.startFresh` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.failed.stoppedPartway` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.failed.title` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.failed.updateApp` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.failed.updateLinkFailed` | none |
| `restore.found.body` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.found.restore` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.found.startFresh` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.found.summary` | none |
| `restore.found.title` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.key.waiting.body` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.key.waiting.check` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.key.waiting.keychainHint` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.key.waiting.startFresh` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.key.waiting.stillMissing` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGateGuidance.test.tsx` |
| `restore.key.waiting.title` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.progress.cancel` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.progress.cancelling` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.progress.downloadPlain` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.progress.finish` | `apps/mobile/src/appEntry/__tests__/StartupStoredDataRecoveryScreen.test.tsx` |
| `restore.progress.keepOpen` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.progress.title` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.progress.verify` | `apps/mobile/src/appEntry/__tests__/StartupStoredDataRecoveryScreen.test.tsx` |
| `restore.startFresh.body` | none |
| `restore.startFresh.cancel` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.startFresh.confirm` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreStartFresh.test.tsx` |
| `restore.startFresh.newerSchemaNote` | none |
| `restore.startFresh.title` | none |
| `restore.startFresh.unreachableNote` | none |
| `restore.success.body` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.success.conflictNote` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.success.consentNote` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreConsentNote.test.tsx` |
| `restore.success.preservedNote` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.success.skippedNote` | none |
| `restore.success.start` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `restore.success.title` | `apps/mobile/src/appEntry/__tests__/FirstRunRestoreGate.test.tsx` |
| `savedMemory.bookmarkDiseasePossibilities` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportBodyReturn.test.tsx` |
| `savedMemory.close` | `apps/mobile/src/ragConversation/__tests__/ArchivedPairedDetails.sqlite.test.tsx` |
| `savedMemory.closeMemory` | none |
| `savedMemory.confirmDelete` | none |
| `savedMemory.confirmed` | `apps/mobile/src/memory/__tests__/SavedMemoryContent.test.tsx` |
| `savedMemory.contentTitle` | none |
| `savedMemory.count` | `apps/mobile/src/memory/__tests__/SavedMemoryPreview.test.tsx` |
| `savedMemory.delete` | `apps/mobile/src/memory/__tests__/stoppedDeletionSavedMemory.sqlite.test.tsx` |
| `savedMemory.deleteFailed` | `apps/mobile/src/memory/__tests__/SavedAgentMemorySwipe.sqlite.test.tsx` |
| `savedMemory.deleteUnavailable` | `apps/mobile/src/memory/__tests__/SavedAgentMemorySwipe.sqlite.test.tsx` |
| `savedMemory.detailTitle` | `apps/mobile/src/memory/__tests__/HistoricalHealthSummaryBookmark.sqlite.test.tsx` |
| `savedMemory.empty` | `apps/mobile/src/memory/__tests__/SavedMemorySurface.test.tsx` |
| `savedMemory.failed` | `apps/mobile/src/memory/__tests__/SavedMemorySurface.test.tsx` |
| `savedMemory.generatedReportDaily` | `apps/mobile/src/memory/__tests__/DailyBookmarkForegroundSupersession.sqlite.test.tsx` |
| `savedMemory.generatedReportDiseasePossibilities` | `apps/mobile/src/generatedReports/__tests__/PossibilityReportBookmark.sqlite.test.tsx` |
| `savedMemory.generatedReportHealthSummary` | `apps/mobile/src/memory/__tests__/HistoricalHealthSummaryBookmark.sqlite.test.tsx` |
| `savedMemory.generatedReportHealthSummarySection` | `apps/mobile/src/memory/__tests__/SemanticHealthSummarySection.sqlite.test.tsx` |
| `savedMemory.generatedReportHealthSummarySectionSaved` | `apps/mobile/src/voiceConversation/__tests__/spokenHealthSummarySectionSave.sqlite.test.tsx` |
| `savedMemory.generatedReportOrigin` | `apps/mobile/src/memory/__tests__/HistoricalHealthSummaryBookmark.sqlite.test.tsx` |
| `savedMemory.generatedReportSaved` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportDetailPresentation.test.tsx` |
| `savedMemory.generatedReportSectionUnverified` | `apps/mobile/src/voiceConversation/__tests__/spokenHealthSummarySectionSave.sqlite.test.tsx` |
| `savedMemory.generatedReportUnavailable` | `apps/mobile/src/memory/__tests__/SavedGeneratedReportLifecycle.test.tsx` |
| `savedMemory.generatedReportVisitQuestions` | `apps/mobile/src/memory/__tests__/SavedBookmarkBodyReturn.test.tsx` |
| `savedMemory.historicalSnapshot` | `apps/mobile/src/memory/__tests__/SavedHistoricalMemoryDetailLock.sqlite.test.tsx` |
| `savedMemory.invalidated` | `apps/mobile/src/memory/__tests__/SavedGeneratedReportLifecycle.test.tsx` |
| `savedMemory.loading` | `apps/mobile/src/memory/__tests__/SavedConversationAnswerDetail.test.tsx` |
| `savedMemory.metadataTitle` | `apps/mobile/src/memory/__tests__/SavedMemoryContent.test.tsx` |
| `savedMemory.missingGeneratedTarget` | `apps/mobile/src/ragConversation/__tests__/spokenSavesInApp.sqlite.test.tsx` |
| `savedMemory.more` | `apps/mobile/src/memory/__tests__/SavedMemoryForegroundScroll.test.tsx` |
| `savedMemory.notFound` | `apps/mobile/src/memory/__tests__/SavedBookmarkDetailForeground.sqlite.test.tsx` |
| `savedMemory.notReused` | `apps/mobile/src/memory/__tests__/stoppedDeletionSavedMemory.sqlite.test.tsx` |
| `savedMemory.openDetail` | `apps/mobile/src/memory/__tests__/SavedMemoryPreview.test.tsx` |
| `savedMemory.openMemory` | none |
| `savedMemory.pickGeneratedReport` | none |
| `savedMemory.preference` | `apps/mobile/src/memory/__tests__/SavedMemoryDetail.test.tsx` |
| `savedMemory.privacy` | `apps/mobile/src/memory/__tests__/SavedMemoryPreview.test.tsx` |
| `savedMemory.quarantinedParent` | `apps/mobile/src/memory/__tests__/SavedHistoricalMemoryDetail.sqlite.test.tsx` |
| `savedMemory.refresh` | none |
| `savedMemory.reload` | `apps/mobile/src/memory/__tests__/SavedGeneratedReportLifecycle.test.tsx` |
| `savedMemory.retry` | `apps/mobile/src/memory/__tests__/RecentManualHistoryHeldLineage.sqlite.test.tsx` |
| `savedMemory.reviewAgain` | `apps/mobile/src/memory/__tests__/UnavailableMemoryContinuity.sqlite.test.tsx` |
| `savedMemory.reviewed` | `apps/mobile/src/memory/__tests__/SavedMemoryContent.test.tsx` |
| `savedMemory.reviewedInteraction` | `apps/mobile/src/memory/__tests__/SavedMemoryContent.test.tsx` |
| `savedMemory.savedAt` | `apps/mobile/src/memory/__tests__/SavedMemoryContent.test.tsx` |
| `savedMemory.share` | `apps/mobile/src/memory/__tests__/SavedMemoryShareGesture.test.tsx` |
| `savedMemory.shareFailed` | `apps/mobile/src/memory/__tests__/SavedMemoryShare.sqlite.test.tsx` |
| `savedMemory.sourceCount` | `apps/mobile/src/memory/__tests__/SavedMemoryContent.test.tsx` |
| `savedMemory.sources` | none |
| `savedMemory.summary` | none |
| `savedMemory.taskContext` | none |
| `savedMemory.title` | `apps/mobile/src/memory/__tests__/SavedMemoryPreview.test.tsx` |
| `savedMemory.userStated` | `apps/mobile/src/memory/__tests__/SavedMemoryContent.test.tsx` |
| `schedule.classifyAppointments` | `apps/mobile/src/calendar/__tests__/CalendarQuickActions.test.tsx` |
| `schedule.manageAppointments` | `apps/mobile/src/calendar/__tests__/CalendarQuickActions.test.tsx` |
| `schedule.subtitle` | `apps/mobile/src/calendar/__tests__/CalendarLinkingScreenNavigation.test.tsx` |
| `schedule.title` | `apps/mobile/src/routes/__tests__/ScheduleRouteRecoveryHeading.test.tsx` |
| `settings.accounts` | none |
| `settings.accountsSummary` | none |
| `settings.aiPrivacy` | none |
| `settings.aiTools` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.group.health` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.group.memory` | `apps/mobile/src/memory/__tests__/savedMemoryTexts.test.tsx` |
| `settings.aiTools.group.records` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.group.save` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.group.saved` | `apps/mobile/src/generatedReports/__tests__/DamagedSavedSummary.sqlite.test.tsx` |
| `settings.aiTools.group.search` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.intro` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.pill.searchConsent` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.route.live` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.route.text` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.rowLabel` | none |
| `settings.aiTools.spoken.available` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.spoken.text-only` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.spoken.with-search-consent` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.answer.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.answer.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.conversations.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.conversations.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.currentStatement.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.currentStatement.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.dailyReport.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.dailyReport.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.documents.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.documents.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.health.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.health.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.healthSummary.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.healthSummary.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.literature.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.literature.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.memory.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.memory.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.memorySource.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.memorySource.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.ordinaryMemory.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.ordinaryMemory.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.possibilities.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.possibilities.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.priorStatement.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.priorStatement.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.recordSource.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.recordSource.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.recordingTranscript.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.recordingTranscript.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.records.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.records.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.research.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.research.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.statedMemory.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.statedMemory.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.summaries.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.summaries.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.visitQuestions.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.visitQuestions.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.web.description` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.aiTools.tool.web.name` | `apps/mobile/src/routes/__tests__/SettingsAiToolPills.test.tsx` |
| `settings.assistantTools` | `apps/mobile/src/routes/__tests__/SettingsDietRoute.sqlite.test.tsx` |
| `settings.authoredNoteMemory.backup` | none |
| `settings.authoredNoteMemory.checking` | `apps/mobile/src/routes/__tests__/SettingsMemoryPreferenceReturn.test.tsx` |
| `settings.authoredNoteMemory.description` | none |
| `settings.authoredNoteMemory.disable` | none |
| `settings.authoredNoteMemory.disableError` | none |
| `settings.authoredNoteMemory.disabling` | `apps/mobile/src/routes/__tests__/SettingsAuthoredRoutineMemory.test.tsx` |
| `settings.authoredNoteMemory.enable` | none |
| `settings.authoredNoteMemory.enableError` | none |
| `settings.authoredNoteMemory.enabling` | `apps/mobile/src/routes/__tests__/SettingsAuthoredRoutineMemory.test.tsx` |
| `settings.authoredNoteMemory.off` | none |
| `settings.authoredNoteMemory.on` | none |
| `settings.authoredNoteMemory.recovery` | none |
| `settings.authoredNoteMemory.retention` | none |
| `settings.authoredNoteMemory.retry` | none |
| `settings.authoredNoteMemory.title` | `apps/mobile/src/routes/__tests__/SettingsMemoryPreferenceReturn.test.tsx` |
| `settings.authoredNoteMemory.unavailable` | `apps/mobile/src/routes/__tests__/SettingsAutomaticMemorySwitch.test.tsx` |
| `settings.automaticMemory.backup` | none |
| `settings.automaticMemory.checking` | `apps/mobile/src/routes/__tests__/SettingsDailyReportMemorySection.test.tsx` |
| `settings.automaticMemory.description` | none |
| `settings.automaticMemory.disable` | none |
| `settings.automaticMemory.disableError` | `apps/mobile/src/routes/__tests__/SettingsDailyMemoryReadRetirement.test.tsx` |
| `settings.automaticMemory.disabling` | `apps/mobile/src/routes/__tests__/SettingsPrivacyAutomaticMemory.test.tsx` |
| `settings.automaticMemory.enable` | none |
| `settings.automaticMemory.enableError` | none |
| `settings.automaticMemory.enabling` | `apps/mobile/src/routes/__tests__/SettingsAuthoredRoutineMemory.test.tsx` |
| `settings.automaticMemory.off` | none |
| `settings.automaticMemory.on` | none |
| `settings.automaticMemory.recovery` | none |
| `settings.automaticMemory.retention` | none |
| `settings.automaticMemory.retry` | none |
| `settings.automaticMemory.title` | `apps/mobile/src/routes/__tests__/SettingsMemoryPreferenceReturn.test.tsx` |
| `settings.automaticMemory.unavailable` | `apps/mobile/src/routes/__tests__/SettingsDailyReportMemorySection.test.tsx` |
| `settings.calendarPrivacy` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings.dailyReminder.authorizationUnknown` | none |
| `settings.dailyReminder.cancel` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderSection.test.tsx` |
| `settings.dailyReminder.changeTime` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `settings.dailyReminder.changeTimeAccessibility` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `settings.dailyReminder.chooseTime` | `apps/mobile/src/routes/__tests__/SettingsNotificationDividers.test.tsx` |
| `settings.dailyReminder.deliveryNote` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `settings.dailyReminder.denied` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `settings.dailyReminder.description` | none |
| `settings.dailyReminder.disabled` | none |
| `settings.dailyReminder.enableWithTime` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderSection.test.tsx` |
| `settings.dailyReminder.enabled` | `apps/mobile/src/routes/__tests__/SettingsNotificationDividers.test.tsx` |
| `settings.dailyReminder.loadError` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `settings.dailyReminder.loading` | `apps/mobile/src/routes/__tests__/SettingsNotificationDividers.test.tsx` |
| `settings.dailyReminder.openSettings` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `settings.dailyReminder.pickerTitle` | none |
| `settings.dailyReminder.retry` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `settings.dailyReminder.saveError` | none |
| `settings.dailyReminder.saveTime` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderSection.test.tsx` |
| `settings.dailyReminder.saving` | none |
| `settings.dailyReminder.scheduleError` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderStatus.test.tsx` |
| `settings.dailyReminder.scheduled` | `apps/mobile/src/routes/__tests__/SettingsDailyReminderForeground.test.tsx` |
| `settings.dailyReminder.time` | `apps/mobile/src/routes/__tests__/SettingsNotificationDividers.test.tsx` |
| `settings.dailyReminder.timeHint` | `apps/mobile/src/routes/__tests__/SettingsNotificationDividers.test.tsx` |
| `settings.dailyReminder.title` | `apps/mobile/src/routes/__tests__/SettingsNotificationDividers.test.tsx` |
| `settings.dailyReminder.toggleHint` | `apps/mobile/src/routes/__tests__/SettingsNotificationDividers.test.tsx` |
| `settings.dailyReportMemory.description` | none |
| `settings.dailyReportMemory.retention` | none |
| `settings.dailyReportMemory.title` | `apps/mobile/src/routes/__tests__/SettingsDailyReportMemorySection.test.tsx` |
| `settings.dailyReportMemory.viewOnly` | `apps/mobile/src/routes/__tests__/SettingsDailyReportMemoryViewOnly.test.tsx` |
| `settings.dataManagement` | none |
| `settings.dataSources` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.affiliationNotice` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.dataVersion` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.foodCount` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.modifiedOn` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.nutritionTitle` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.openOriginal` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.openOriginalError` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.openOriginalLabel` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.processingNotice` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.providers` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.referenceNotice` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dataSources.useCondition` | `apps/mobile/src/routes/__tests__/SettingsDataSourcesRoute.test.tsx` |
| `settings.dietMenuAuto.checking` | none |
| `settings.dietMenuAuto.disable` | none |
| `settings.dietMenuAuto.info` | none |
| `settings.dietMenuAuto.offFailed` | `apps/mobile/src/routes/__tests__/SettingsDietMenuAutoAnalysisSection.test.tsx` |
| `settings.dietMenuAuto.onFailed` | none |
| `settings.dietMenuAuto.onWithoutConsent` | `apps/mobile/src/routes/__tests__/SettingsDietMenuAutoAnalysisSection.test.tsx` |
| `settings.dietMenuAuto.title` | `apps/mobile/src/diet/__tests__/mealMenuSwitchInterruption.sqlite.test.tsx` |
| `settings.dietMenuAuto.unavailable` | none |
| `settings.dietMenuAuto.unsupported` | none |
| `settings.dietRecordSharing.checking` | none |
| `settings.dietRecordSharing.onDevice` | none |
| `settings.dietRecordSharing.partial` | none |
| `settings.dietRecordSharing.saveFailed` | none |
| `settings.dietRecordSharing.searchUnavailable` | none |
| `settings.dietRecordSharing.turnOff` | `apps/mobile/src/routes/__tests__/SettingsDietRecordSharingSection.test.tsx` |
| `settings.dietRecordSharing.unavailable` | none |
| `settings.displayMode` | `apps/mobile/src/routes/__tests__/SettingsRoute.test.tsx` |
| `settings.displayMode.dark` | `apps/mobile/__tests__/AppDisplayMode.test.tsx` |
| `settings.displayMode.light` | `apps/mobile/__tests__/AppDisplayMode.test.tsx` |
| `settings.displayMode.system` | `apps/mobile/__tests__/AppDisplayMode.test.tsx` |
| `settings.externalProviders` | `apps/mobile/src/routes/__tests__/SettingsRoute.test.tsx` |
| `settings.externalTransfer` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings.externalTransferPrivacy` | `apps/mobile/src/privacy/__tests__/PrivacyNoticeAndNeutralSummary.test.tsx` |
| `settings.externalTransferSummary` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings.featureModels` | `apps/mobile/src/routes/__tests__/SettingsRoute.test.tsx` |
| `settings.healthData` | none |
| `settings.healthData.authorizationDiagnostic` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteRecovery.test.tsx` |
| `settings.healthData.authorizationDiagnostic.code.healthDataUnavailable` | none |
| `settings.healthData.authorizationDiagnostic.code.presentationUnavailable` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteRecovery.test.tsx` |
| `settings.healthData.authorizationDiagnostic.code.requestFailed` | `apps/mobile/src/routes/__tests__/SettingsAuthorizationReceipt.test.tsx` |
| `settings.healthData.authorizationDiagnostic.code.unsupportedFeature` | none |
| `settings.healthData.authorizationDiagnostic.stage.authorization` | `apps/mobile/src/routes/__tests__/SettingsAuthorizationReceipt.test.tsx` |
| `settings.healthData.authorizationDiagnostic.stage.availability` | none |
| `settings.healthData.authorizationDiagnostic.stage.medicationRequest` | none |
| `settings.healthData.authorizationDiagnostic.stage.presentation` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteRecovery.test.tsx` |
| `settings.healthData.authorizationDiagnostic.stage.standardRequest` | none |
| `settings.healthData.authorizationMedicationRequestFailed` | none |
| `settings.healthData.authorizationPresentationFailed` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRouteRecovery.test.tsx` |
| `settings.healthData.authorizationRequestFailed` | `apps/mobile/src/routes/__tests__/SettingsAuthorizationReceipt.test.tsx` |
| `settings.healthData.authorizationStandardRequestFailed` | none |
| `settings.healthData.authorizationUnavailable` | none |
| `settings.healthData.authorizationUnsupportedFeature` | none |
| `settings.healthData.autoSyncDisabled` | `apps/mobile/src/routes/__tests__/HealthSelectionCheckboxParity.test.tsx` |
| `settings.healthData.autoSyncEnabled` | `apps/mobile/src/routes/__tests__/HealthSelectionCheckboxParity.test.tsx` |
| `settings.healthData.description` | none |
| `settings.healthData.disabled` | none |
| `settings.healthData.lastSync` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.healthData.loadError` | none |
| `settings.healthData.loading` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.healthData.localOnly` | `apps/mobile/src/onboarding/__tests__/OnboardingHingeColumn.test.tsx` |
| `settings.healthData.retryable` | none |
| `settings.healthData.save` | none |
| `settings.healthData.saved` | none |
| `settings.healthData.saving` | `apps/mobile/src/onboarding/__tests__/RecordSyncProgressFlow.test.tsx` |
| `settings.healthData.selectionSaveFailed` | `apps/mobile/src/routes/__tests__/HealthDataIntegrationRoute.test.tsx` |
| `settings.healthData.statusLoadError` | none |
| `settings.healthData.title` | none |
| `settings.healthDataSummary` | none |
| `settings.healthPrivacy` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings.informationFor` | `apps/mobile/src/routes/__tests__/SettingsMemoryControl.test.tsx` |
| `settings.integrations` | none |
| `settings.memory` | `apps/mobile/src/memory/__tests__/savedMemoryTexts.test.tsx` |
| `settings.memoryRecovery.cancel` | none |
| `settings.memoryRecovery.check` | `apps/mobile/src/routes/__tests__/SettingsMemoryControl.test.tsx` |
| `settings.memoryRecovery.confirm` | none |
| `settings.memoryRecovery.turnOff` | none |
| `settings.notifications` | `apps/mobile/src/routes/__tests__/SettingsNotificationsRoute.test.tsx` |
| `settings.openSystemSettings` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings.openSystemSettingsError` | `apps/mobile/src/routes/__tests__/SettingsBackupRouteActions.test.tsx` |
| `settings.otherSettings` | none |
| `settings.permission.calendar` | none |
| `settings.permission.healthData` | none |
| `settings.permission.microphone` | none |
| `settings.permission.microphoneTitle` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings.permission.speechRecognition` | none |
| `settings.permission.speechRecognitionTitle` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings.permissionGuidance` | none |
| `settings.permissions` | `apps/mobile/src/routes/__tests__/SettingsPrivacyRouteAdaptive.test.tsx` |
| `settings.permissionsAndSync` | `apps/mobile/src/routes/__tests__/SettingsRoute.test.tsx` |
| `settings.privacyPolicy` | `apps/mobile/src/privacy/__tests__/PrivacyNoticeAndNeutralSummary.test.tsx` |
| `settings.processWitness.bridgeConfirmed` | `apps/mobile/src/routes/__tests__/ProcessDiagnosticWitnessSettings.test.tsx` |
| `settings.processWitness.bridgeMissing` | `apps/mobile/src/routes/__tests__/ProcessDiagnosticWitnessSettings.test.tsx` |
| `settings.processWitness.launchConfirmed` | `apps/mobile/src/routes/__tests__/ProcessDiagnosticWitnessSettings.test.tsx` |
| `settings.processWitness.launchMissing` | none |
| `settings.processWitness.read` | `apps/mobile/src/routes/__tests__/ProcessDiagnosticWitnessSettings.test.tsx` |
| `settings.processWitness.reading` | `apps/mobile/src/routes/__tests__/ProcessDiagnosticWitnessSettings.test.tsx` |
| `settings.processWitness.unavailable` | `apps/mobile/src/routes/__tests__/ProcessDiagnosticWitnessSettings.test.tsx` |
| `settings.provider` | none |
| `settings.providerSummary` | none |
| `settings.replyNotification.denied` | `apps/mobile/src/routes/__tests__/SettingsReplyNotificationSection.test.tsx` |
| `settings.replyNotification.description` | none |
| `settings.replyNotification.enabled` | `apps/mobile/src/routes/__tests__/SettingsReplyNotificationSection.test.tsx` |
| `settings.replyNotification.error` | `apps/mobile/src/routes/__tests__/SettingsViewportWidth.test.tsx` |
| `settings.replyNotification.preview` | `apps/mobile/src/routes/__tests__/SettingsReplyNotificationSection.test.tsx` |
| `settings.replyNotification.previewRisk` | `apps/mobile/src/routes/__tests__/SettingsReplyNotificationSection.test.tsx` |
| `settings.replyNotification.title` | `apps/mobile/src/routes/__tests__/SettingsReplyNotificationSection.test.tsx` |
| `settings.routineMemory.backup` | none |
| `settings.routineMemory.checking` | `apps/mobile/src/routes/__tests__/SettingsMemoryPreferenceReturn.test.tsx` |
| `settings.routineMemory.description` | none |
| `settings.routineMemory.disable` | none |
| `settings.routineMemory.disableError` | none |
| `settings.routineMemory.disabling` | `apps/mobile/src/routes/__tests__/SettingsAuthoredRoutineMemory.test.tsx` |
| `settings.routineMemory.enable` | none |
| `settings.routineMemory.enableError` | none |
| `settings.routineMemory.enabling` | `apps/mobile/src/routes/__tests__/SettingsAuthoredRoutineMemory.test.tsx` |
| `settings.routineMemory.off` | none |
| `settings.routineMemory.on` | none |
| `settings.routineMemory.recovery` | none |
| `settings.routineMemory.retention` | none |
| `settings.routineMemory.retry` | none |
| `settings.routineMemory.title` | `apps/mobile/src/routes/__tests__/SettingsMemoryPreferenceReturn.test.tsx` |
| `settings.routineMemory.unavailable` | `apps/mobile/src/routes/__tests__/SettingsAutomaticMemorySwitch.test.tsx` |
| `settings.summary` | none |
| `settings.syncStatus.attemptedFeatures` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.calendar` | `apps/mobile/src/routes/__tests__/SettingsCalendarPermissionSection.test.tsx` |
| `settings.syncStatus.calendar.denied` | none |
| `settings.syncStatus.calendar.error` | none |
| `settings.syncStatus.calendar.fullAccess` | none |
| `settings.syncStatus.calendar.loading` | none |
| `settings.syncStatus.calendar.notChecked` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.calendar.notDetermined` | `apps/mobile/src/routes/__tests__/SettingsCalendarPermissionSection.test.tsx` |
| `settings.syncStatus.calendar.refresh` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.calendar.refreshing` | none |
| `settings.syncStatus.calendar.requestAccess` | `apps/mobile/src/routes/__tests__/SettingsCalendarPermissionSection.test.tsx` |
| `settings.syncStatus.calendar.requestingAccess` | none |
| `settings.syncStatus.calendar.restricted` | none |
| `settings.syncStatus.calendar.updatedAt` | none |
| `settings.syncStatus.calendar.writeOnly` | none |
| `settings.syncStatus.complete` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.completedAt` | none |
| `settings.syncStatus.continuing` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRouteBoundedWait.test.tsx` |
| `settings.syncStatus.featureState.complete` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `settings.syncStatus.featureState.disabled` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `settings.syncStatus.featureState.indeterminate` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `settings.syncStatus.featureState.noChange` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRouteBoundedWait.test.tsx` |
| `settings.syncStatus.featureState.pending` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `settings.syncStatus.featureState.retryable` | `apps/mobile/src/routes/__tests__/SettingsCalendarPermissionSection.test.tsx` |
| `settings.syncStatus.featureState.running` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRouteBoundedWait.test.tsx` |
| `settings.syncStatus.healthData` | none |
| `settings.syncStatus.healthFooterComplete` | `apps/mobile/src/routes/__tests__/SettingsPermissionDismissal.test.tsx` |
| `settings.syncStatus.inProgress` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.loadError` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRoute.test.tsx` |
| `settings.syncStatus.noResult` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.noSelection` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRoute.test.tsx` |
| `settings.syncStatus.openSettings` | none |
| `settings.syncStatus.openSettingsError` | none |
| `settings.syncStatus.preparing` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRouteBoundedWait.test.tsx` |
| `settings.syncStatus.progress` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRouteBoundedWait.test.tsx` |
| `settings.syncStatus.readbackError` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `settings.syncStatus.recovery` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.retry` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.retryable` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusRoute.test.tsx` |
| `settings.syncStatus.retrying` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.savedCheckpointAt` | `apps/mobile/src/routes/__tests__/SettingsRecentSyncList.test.tsx` |
| `settings.syncStatus.skipped` | `apps/mobile/src/routes/__tests__/SettingsPermissionDismissal.test.tsx` |
| `settings.syncStatus.title` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatus.updatedAt` | `apps/mobile/src/routes/__tests__/SettingsSyncStatusProtectionReturn.test.tsx` |
| `settings.syncStatusSummary` | none |
| `settings.title` | `apps/mobile/src/routes/__tests__/SettingsRoute.test.tsx` |
| `settings.visitQuestionsLinkMemory.backup` | none |
| `settings.visitQuestionsLinkMemory.checking` | `apps/mobile/src/routes/__tests__/SettingsMemoryPreferenceReturn.test.tsx` |
| `settings.visitQuestionsLinkMemory.description` | none |
| `settings.visitQuestionsLinkMemory.disable` | none |
| `settings.visitQuestionsLinkMemory.disableError` | `apps/mobile/src/routes/__tests__/SettingsVisitQuestionsLinkMemory.sqlite.test.tsx` |
| `settings.visitQuestionsLinkMemory.disabling` | `apps/mobile/src/routes/__tests__/SettingsVisitQuestionsLinkMemory.sqlite.test.tsx` |
| `settings.visitQuestionsLinkMemory.enable` | none |
| `settings.visitQuestionsLinkMemory.enableError` | none |
| `settings.visitQuestionsLinkMemory.enabling` | `apps/mobile/src/routes/__tests__/SettingsVisitQuestionsLinkMemory.sqlite.test.tsx` |
| `settings.visitQuestionsLinkMemory.off` | none |
| `settings.visitQuestionsLinkMemory.on` | none |
| `settings.visitQuestionsLinkMemory.recovery` | none |
| `settings.visitQuestionsLinkMemory.retention` | none |
| `settings.visitQuestionsLinkMemory.retry` | none |
| `settings.visitQuestionsLinkMemory.title` | `apps/mobile/src/routes/__tests__/SettingsMemoryPreferenceReturn.test.tsx` |
| `settings.visitQuestionsLinkMemory.unavailable` | `apps/mobile/src/routes/__tests__/SettingsAutomaticMemorySwitch.test.tsx` |
| `sourceDisplay.caution` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `sourceDisplay.citedRecords` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceDetailPresentation.test.tsx` |
| `sourceDisplay.contrary` | none |
| `sourceDisplay.doseOccurred` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceVisualStates.test.tsx` |
| `sourceDisplay.doseRecorded` | none |
| `sourceDisplay.generatedNotFact` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `sourceDisplay.inspect` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceDetailPresentation.test.tsx` |
| `sourceDisplay.measurementAt` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceHealthMeasurement.test.tsx` |
| `sourceDisplay.measurementStart` | `apps/mobile/src/routes/overview/OverviewRecentChangesSources.sqlite.test.tsx` |
| `sourceDisplay.metadataOnly` | none |
| `sourceDisplay.occurredAt` | `apps/mobile/src/aiFeatures/integration/__tests__/PersonalSourceSheet.test.tsx` |
| `sourceDisplay.openFailed` | none |
| `sourceDisplay.perMinute` | `apps/mobile/src/aiFeatures/integration/__tests__/DailyReportFocusSalience.sqlite.test.tsx` |
| `sourceDisplay.previousSource` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `sourceDisplay.researchTitle` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `sourceDisplay.retrievedAt` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `sourceDisplay.selectSaved` | `apps/mobile/src/aiFeatures/integration/__tests__/EvidenceSourceRangeAccessibility.test.tsx` |
| `sourceDisplay.sourceStatus` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `sourceDisplay.steps` | `apps/mobile/src/ui/charts/__tests__/ChartPlotDailyTicks.test.tsx` |
| `sourceDisplay.supporting` | `apps/mobile/src/aiFeatures/integration/__tests__/artifactSourceDrilldown.test.tsx` |
| `sourceDisplay.unverifiedCurrentStatus` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `sourceDisplay.webExplanation` | `apps/mobile/src/aiFeatures/integration/__tests__/lockedPersonalSources.sqlite.test.tsx` |
| `storageRecovery.appRestore.action` | `apps/mobile/src/assistantAppearance/__tests__/StartupDefaultStoredDataRestore.test.tsx` |
| `storageRecovery.appRestore.body` | `apps/mobile/src/assistantAppearance/__tests__/StartupDefaultStoredDataRestore.test.tsx` |
| `storageRecovery.appRestore.title` | `apps/mobile/src/assistantAppearance/__tests__/StartupDefaultStoredDataRestore.test.tsx` |
| `storageRecovery.cancel` | none |
| `storageRecovery.check.body` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.check.lastSeen` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.check.title` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.checkAgain` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.confirm.action` | none |
| `storageRecovery.confirm.body` | none |
| `storageRecovery.confirm.title` | none |
| `storageRecovery.fileMissing.body` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.fileMissing.title` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.fresh.title` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.keyMissing.body` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.keyMissing.moved.body` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.keyMissing.moved.title` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.keyMissing.sameDevice.body` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.keyMissing.sameDevice.title` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.keyMissing.title` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.keyMissing.warning` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.partial.body` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.partial.title` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.restore.body` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.restore.link` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.restore.linkFailed` | `apps/mobile/src/appEntry/__tests__/StartupStoredDataRecoveryScreen.test.tsx` |
| `storageRecovery.restore.linkHint` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.restore.title` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.restoreFailed` | `apps/mobile/src/appEntry/__tests__/StartupStoredDataRecoveryScreen.test.tsx` |
| `storageRecovery.startFresh` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.startFreshFailed` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `storageRecovery.warning` | `apps/mobile/src/appEntry/__tests__/StoredRecordsSeenLine.test.tsx` |
| `summaryEvidence.health` | none |
| `summaryEvidence.literature` | none |
| `summaryEvidence.memory` | none |
| `summaryEvidence.more` | none |
| `summaryEvidence.notDiagnosis` | `apps/mobile/src/aiFeatures/integration/__tests__/diseaseConversationPhotosUsed.sqlite.test.tsx` |
| `summaryEvidence.open` | none |
| `summaryEvidence.openFailed` | none |
| `summaryEvidence.scope` | `apps/mobile/src/aiFeatures/integration/__tests__/diseaseConversationPhotosUsed.sqlite.test.tsx` |
| `summaryHistory.empty` | `apps/mobile/src/diseaseHypotheses/__tests__/SummaryHistoryOuterEdge.test.tsx` |
| `summaryHistory.loadFailed` | none |
| `summaryHistory.loading` | `apps/mobile/src/diseaseHypotheses/__tests__/SummaryHistoryOuterEdge.test.tsx` |
| `summaryHistory.more` | none |
| `summaryHistory.periodUnavailable` | `apps/mobile/src/diseaseHypotheses/__tests__/SavedSummaryQuarantine.test.tsx` |
| `summaryHistory.reload` | none |
| `summaryHistory.reviewPrescription` | `apps/mobile/src/diseaseHypotheses/__tests__/SavedSummaryHistory.test.tsx` |
| `summaryHistory.reviewSleepCount` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportContent.test.tsx` |
| `summaryHistory.reviewSleepDuration` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportContent.test.tsx` |
| `summaryHistory.reviewSteps` | `apps/mobile/src/generatedReports/__tests__/GeneratedReportContent.test.tsx` |
| `summaryHistory.saved` | `apps/mobile/src/diseaseHypotheses/__tests__/SavedSummaryHistory.test.tsx` |
| `summaryHistory.sourceChanged` | none |
| `summaryHistory.title` | `apps/mobile/src/diseaseHypotheses/__tests__/SummaryHistoryOuterEdge.test.tsx` |
| `summaryHistory.unknownLineage` | `apps/mobile/src/diseaseHypotheses/__tests__/SavedSummaryHistory.test.tsx` |
| `treatmentSafety.adult` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.backPain` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.benefitsRisks` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `treatmentSafety.breathing` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.checking` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `treatmentSafety.chestPain` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.child` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.chooseHypertension` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `treatmentSafety.chooseSource` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `treatmentSafety.clinicianCondition` | none |
| `treatmentSafety.clinicianPromptly` | none |
| `treatmentSafety.close` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `treatmentSafety.conditionalEmergency` | none |
| `treatmentSafety.confirm` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.confirmSymptoms` | none |
| `treatmentSafety.confirmation` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `treatmentSafety.currentReading` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.deleteSaved` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentHistory.sqlite.test.tsx` |
| `treatmentSafety.diastolic` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.discussAtVisit` | none |
| `treatmentSafety.discussOptions` | none |
| `treatmentSafety.emergency` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentAction.sqlite.test.tsx` |
| `treatmentSafety.followUp` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentHistory.sqlite.test.tsx` |
| `treatmentSafety.generalEducation` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentHistory.sqlite.test.tsx` |
| `treatmentSafety.generalOptions` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentHistory.sqlite.test.tsx` |
| `treatmentSafety.hypertensionOverview` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentAction.sqlite.test.tsx` |
| `treatmentSafety.hypertensionTopic` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentAction.sqlite.test.tsx` |
| `treatmentSafety.inputRequired` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentAction.sqlite.test.tsx` |
| `treatmentSafety.noSaved` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `treatmentSafety.noSources` | none |
| `treatmentSafety.none` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.numbness` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.open` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `treatmentSafety.openPublicSource` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentAction.sqlite.test.tsx` |
| `treatmentSafety.openSource` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `treatmentSafety.population` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.possibleCondition` | none |
| `treatmentSafety.pregnant` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.privateInput` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.recordQuestion` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `treatmentSafety.recordReadings` | none |
| `treatmentSafety.recordUncertainty` | none |
| `treatmentSafety.reopen` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `treatmentSafety.repeatReading` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentAction.sqlite.test.tsx` |
| `treatmentSafety.reportedCondition` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `treatmentSafety.saveAndConfirm` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.saved` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `treatmentSafety.skip` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.sourceClinician` | none |
| `treatmentSafety.sourceLimits` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentHistory.sqlite.test.tsx` |
| `treatmentSafety.sourcePossibility` | none |
| `treatmentSafety.sourceReported` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentOwnership.sqlite.test.tsx` |
| `treatmentSafety.speech` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.symptoms` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.systolic` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.unknown` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.verifyReading` | none |
| `treatmentSafety.vision` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.weakness` | `apps/mobile/src/treatmentContext/__tests__/TreatmentSafetyForm.test.tsx` |
| `treatmentSafety.withheld` | `apps/mobile/src/ragConversation/__tests__/ConversationTreatmentLoading.test.tsx` |
| `unifiedConsent.choiceUnsaved` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.choicesUnreadable` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.closeFullText` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.linkOpenError` | `apps/mobile/src/privacy/__tests__/PrivacyNoticeAndNeutralSummary.test.tsx` |
| `unifiedConsent.overseasTransferNeeded` | `apps/mobile/src/agent/execution/__tests__/OverseasTransferSheetChoice.test.tsx` |
| `unifiedConsent.overseasTransferSheetTitle` | `apps/mobile/src/agent/execution/__tests__/OverseasTransferSheetChoice.test.tsx` |
| `unifiedConsent.overseasTransferSubtitle` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.overseasTransferTitle` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.overseasTransferViewFull` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.overseasTransferViewFullLabel` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.privacyPolicySubtitle` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.privacyPolicyTitle` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.privacyPolicyViewFull` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.privacyPolicyViewFullLabel` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.sectionDescription` | `apps/mobile/src/agent/execution/__tests__/UnifiedConsentManagement.test.tsx` |
| `unifiedConsent.sectionTitle` | `apps/mobile/src/providers/selection/__tests__/UnifiedConsentSettingsPage.sqlite.test.tsx` |
| `visitCard.clarification` | `apps/mobile/src/nextVisitQuestions/__tests__/clarificationReview.test.tsx` |
| `visitCard.doneEditing` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `visitCard.down` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `visitCard.edit` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitAppointmentIcon.test.tsx` |
| `visitCard.editDetails` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitAppointmentIcon.test.tsx` |
| `visitCard.generatedSource` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedGeneratedSource.test.tsx` |
| `visitCard.grounded` | none |
| `visitCard.legacy` | `apps/mobile/src/nextVisitQuestions/__tests__/clarificationReview.test.tsx` |
| `visitCard.openDocumentSource` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCitationRender.sqlite.test.tsx` |
| `visitCard.remove` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `visitCard.singleSource` | `apps/mobile/src/nextVisitQuestions/__tests__/SavedQuestionIdentity.test.tsx` |
| `visitCard.sourceOrdinal` | none |
| `visitCard.up` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitQuestionReadingOrder.test.tsx` |
| `visitDayQuestions.currentQuestions` | `apps/mobile/src/routes/VisitDayQuestionsReadingParity.test.tsx` |
| `visitDayQuestions.empty` | none |
| `visitDayQuestions.open` | none |
| `visitDayQuestions.originalDate` | `apps/mobile/src/routes/VisitDayQuestionsReadingParity.test.tsx` |
| `visitDayQuestions.provenance` | none |
| `visitDayQuestions.readOnly` | none |
| `visitDayQuestions.selectedAppointment` | `apps/mobile/src/routes/VisitDayQuestionsReadingParity.test.tsx` |
| `visitDayQuestions.title` | none |
| `visitDayQuestions.unknownDate` | `apps/mobile/src/nextVisitQuestions/__tests__/documentCaveatRender.sqlite.test.tsx` |
| `visitQuestions.conversation.actions.prepare` | `apps/mobile/src/ragConversation/__tests__/ConversationChoiceAvailability.test.tsx` |
| `visitQuestions.conversation.actions.regenerate` | `apps/mobile/src/ragConversation/__tests__/ConversationVisitMemoryControls.test.tsx` |
| `visitQuestions.conversation.answer.ready` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitShortcutRoundTrip.sqlite.test.tsx` |
| `visitQuestions.conversation.clarifyGoal` | `apps/mobile/src/ragConversation/__tests__/ConversationMessageTimestamps.sqlite.test.tsx` |
| `visitQuestions.conversation.readOnly.closed` | `apps/mobile/src/ragConversation/__tests__/ConversationArchivedVisitInline.sqlite.test.tsx` |
| `visitQuestions.conversation.readOnly.regenerate` | `apps/mobile/src/ragConversation/__tests__/ConversationStoredVisitCard.sqlite.test.tsx` |
| `visitQuestions.conversation.regenerate.pendingMessage` | none |
| `visitQuestions.conversation.restorationNotice` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionCommittedNotes.sqlite.test.tsx` |
| `visitQuestions.conversation.save.conflict` | none |
| `visitQuestions.conversation.save.failed` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationVisitSavedQuestionKept.sqlite.test.tsx` |
| `visitQuestions.conversation.save.searchPending` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationVisitMemoryNotice.sqlite.test.tsx` |
| `visitQuestions.generation.unavailable` | none |
| `visitQuestions.inline.actions.save` | `apps/mobile/src/ragConversation/__tests__/ConversationVisitMemoryControls.test.tsx` |
| `visitQuestions.inline.actions.saveCount` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitAppointmentIcon.test.tsx` |
| `visitQuestions.inline.actions.saving` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationVisitQuestionCard.test.tsx` |
| `visitQuestions.inline.emptySelection` | none |
| `visitQuestions.inline.generationDetails` | none |
| `visitQuestions.inline.question.label` | none |
| `visitQuestions.inline.question.origin.new` | none |
| `visitQuestions.inline.question.origin.saved` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationReadOnlyVisitCard.sqlite.test.tsx` |
| `visitQuestions.inline.question.select` | `apps/mobile/src/nextVisitQuestions/__tests__/VisitAppointmentIcon.test.tsx` |
| `visitQuestions.inline.title` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitShortcutRoundTrip.sqlite.test.tsx` |
| `visitQuestions.manual.actions.cancel` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `visitQuestions.manual.actions.confirmAsked` | `apps/mobile/src/ragConversation/__tests__/ManualVisitSpacing.test.tsx` |
| `visitQuestions.manual.actions.confirmAskedHint` | `apps/mobile/src/ragConversation/__tests__/ManualVisitSpacing.test.tsx` |
| `visitQuestions.manual.actions.edit` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `visitQuestions.manual.actions.reload` | `apps/mobile/src/routes/__tests__/DeletedVisitAnswersHosts.test.tsx` |
| `visitQuestions.manual.actions.retrySave` | `apps/mobile/src/ragConversation/__tests__/ManualVisitRecords.test.tsx` |
| `visitQuestions.manual.actions.save` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `visitQuestions.manual.actions.saving` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `visitQuestions.manual.answer.empty` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `visitQuestions.manual.answer.label` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `visitQuestions.manual.answer.speakerUncertainty` | none |
| `visitQuestions.manual.answer.userEdited` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `visitQuestions.manual.evidence.found` | none |
| `visitQuestions.manual.evidence.indeterminate` | `apps/mobile/src/ragConversation/__tests__/ManualVisitRecords.test.tsx` |
| `visitQuestions.manual.evidence.notFound` | `apps/mobile/src/ragConversation/__tests__/ManualVisitRecords.test.tsx` |
| `visitQuestions.manual.instructions` | `apps/mobile/src/routes/__tests__/DeletedVisitAnswersHosts.test.tsx` |
| `visitQuestions.manual.loadError` | `apps/mobile/src/routes/__tests__/DeletedVisitAnswersHosts.test.tsx` |
| `visitQuestions.manual.questionAtConfirmation` | `apps/mobile/src/ragConversation/__tests__/manualVisitAskedQuestionControls.test.tsx` |
| `visitQuestions.manual.saveUnconfirmed` | `apps/mobile/src/ragConversation/__tests__/ManualVisitRecords.test.tsx` |
| `visitQuestions.manual.source.deleted` | `apps/mobile/src/routes/__tests__/DeletedVisitAnswersHosts.test.tsx` |
| `visitQuestions.manual.source.deletedLoadError` | `apps/mobile/src/routes/__tests__/DeletedVisitAnswersHosts.test.tsx` |
| `visitQuestions.manual.source.recordingAnalysis` | `apps/mobile/src/ragConversation/__tests__/ManualVisitRecords.test.tsx` |
| `visitQuestions.manual.source.stale` | none |
| `visitQuestions.manual.status.confirmed` | `apps/mobile/src/aiFeatures/integration/__tests__/visitListOutlivesSource.sqlite.test.tsx` |
| `visitQuestions.manual.status.pending` | `apps/mobile/src/ragConversation/__tests__/manualVisitRecordingFree.integration.test.tsx` |
| `visitQuestions.manual.status.saveUnconfirmed` | `apps/mobile/src/ragConversation/__tests__/ManualVisitRecords.test.tsx` |
| `visitQuestions.manual.status.saving` | `apps/mobile/src/ragConversation/__tests__/manualVisitRecordingFree.integration.test.tsx` |
| `visitQuestions.manual.title` | `apps/mobile/src/routes/__tests__/DeletedVisitAnswersHosts.test.tsx` |
| `visitQuestions.presentation.noEvidence` | none |
| `visitQuestions.presentation.staleEvidence` | none |
| `visitQuestions.recap.actions.playOriginalRecording` | `apps/mobile/src/ragConversation/__tests__/retainedRecap.sqlite.test.tsx` |
| `visitQuestions.recap.actions.retry` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedRecaps.test.tsx` |
| `visitQuestions.recap.answer.empty` | none |
| `visitQuestions.recap.answer.quotation` | `apps/mobile/src/ragConversation/__tests__/retainedRecap.sqlite.test.tsx` |
| `visitQuestions.recap.answer.speakerUncertainty` | `apps/mobile/src/ragConversation/__tests__/retainedRecap.sqlite.test.tsx` |
| `visitQuestions.recap.answer.summary` | `apps/mobile/src/ragConversation/__tests__/retainedRecap.sqlite.test.tsx` |
| `visitQuestions.recap.answer.userEdited` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedRecaps.test.tsx` |
| `visitQuestions.recap.heading` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedRecaps.test.tsx` |
| `visitQuestions.recap.loadError` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedRecaps.test.tsx` |
| `visitQuestions.recap.questionStatus.evidenceFound` | `apps/mobile/src/ragConversation/__tests__/retainedRecap.sqlite.test.tsx` |
| `visitQuestions.recap.questionStatus.notFound` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedRecaps.test.tsx` |
| `visitQuestions.recap.questionStatus.uncertain` | none |
| `visitQuestions.recap.status.consentRequired` | none |
| `visitQuestions.recap.status.failed` | `apps/mobile/src/ragConversation/__tests__/ConversationSavedRecaps.test.tsx` |
| `visitQuestions.recap.status.noQuestions` | none |
| `visitQuestions.recap.status.pending` | none |
| `visitQuestions.refused.evidenceChanged` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionQuotedDate.sqlite.test.tsx` |
| `visitQuestions.refused.sourceDeleted` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionPartialSearchRetry.sqlite.test.tsx` |
| `visitQuestions.refused.unsupportedValue` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationVisitNewQuestionRefused.sqlite.test.tsx` |
| `visitQuestions.removeSaved.answers` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `visitQuestions.removeSaved.body` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `visitQuestions.removeSaved.both` | none |
| `visitQuestions.removeSaved.calls` | none |
| `visitQuestions.removeSaved.confirm` | none |
| `visitQuestions.removeSaved.memories` | none |
| `visitQuestions.removeSaved.mine` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `visitQuestions.removeSaved.records` | none |
| `visitQuestions.removeSaved.reports` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `visitQuestions.removeSaved.reworded` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `visitQuestions.removeSaved.skipped` | none |
| `visitQuestions.removeSaved.title` | none |
| `visitQuestions.removeSaved.together` | `apps/mobile/src/nextVisitQuestions/__tests__/QuestionCopyPrompt.test.tsx` |
| `visitQuestions.restore.changedGeneratedSource` | none |
| `visitQuestions.restore.changedHealthContext` | none |
| `visitQuestions.restore.changedList` | none |
| `visitQuestions.restore.invalidQuestion` | `apps/mobile/src/routes/overview/OverviewCardScreenTrace.sqlite.test.tsx` |
| `visitQuestions.restore.legacyPeriodUnavailable` | none |
| `visitQuestions.restore.missingSource` | none |
| `visitQuestions.restore.readerUnavailable` | none |
| `visitQuestions.restore.retry` | `apps/mobile/src/nextVisitQuestions/__tests__/savedQuestionsAppointment.test.tsx` |
| `visitQuestions.restore.staleTranscript` | none |
| `visitQuestions.restore.unsupportedSavedFormat` | `apps/mobile/src/nextVisitQuestions/__tests__/savedQuestionsAppointment.test.tsx` |
| `visitQuestions.retained.loadError` | none |
| `visitQuestions.retained.retry` | none |
| `visitQuestions.review.actions.cancel` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.actions.confirm` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.actions.saving` | none |
| `visitQuestions.review.empty` | none |
| `visitQuestions.review.evidence.heading` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.evidence.source.personalRecord` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.evidence.source.reviewedMemory` | none |
| `visitQuestions.review.memory.available` | none |
| `visitQuestions.review.memory.none` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.memory.unavailable` | none |
| `visitQuestions.review.question.label` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.moveDown` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.moveDownAction` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.moveUp` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.moveUpAction` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.number` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.priority.important` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.priority.routine` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.priorityLabel` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.priorityStatus` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.rationale` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.remove` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.question.removeAction` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.review.title` | `apps/mobile/src/agent/visitQuestions/__tests__/VisitQuestionReview.test.tsx` |
| `visitQuestions.rule.questionNotKorean` | `apps/mobile/src/nextVisitQuestions/__tests__/adaptiveColumns.test.tsx` |
| `visitQuestions.rule.questionRepeated` | `apps/mobile/src/aiFeatures/integration/__tests__/visitRestorationNoticePresentation.test.tsx` |
| `visitQuestions.rule.questionTooLong` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionTextRules.sqlite.test.tsx` |
| `visitQuestions.rule.questionTooShort` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionTextRules.sqlite.test.tsx` |
| `visitQuestions.rule.questionWithoutMark` | `apps/mobile/src/nextVisitQuestions/__tests__/adaptiveColumns.test.tsx` |
| `visitQuestions.rule.rationaleNotKorean` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionTextRules.sqlite.test.tsx` |
| `visitQuestions.rule.rationaleTooLong` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionTextRules.sqlite.test.tsx` |
| `visitQuestions.rule.rationaleTooShort` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionTextRules.sqlite.test.tsx` |
| `visitQuestions.save.appointmentChanged` | `apps/mobile/src/aiFeatures/integration/__tests__/ConversationVisitSavedQuestionKept.sqlite.test.tsx` |
| `visitQuestions.save.fixFirst` | `apps/mobile/src/nextVisitQuestions/__tests__/adaptiveColumns.test.tsx` |
| `visitQuestions.save.refusedCount` | `apps/mobile/src/aiFeatures/integration/__tests__/visitQuestionPartialSearchRetry.sqlite.test.tsx` |
| `visitQuestions.save.storageFailed` | `apps/mobile/src/aiFeatures/integration/__tests__/visitRestorationNoticePresentation.test.tsx` |
| `visitQuestions.saved.count` | none |
| `visitQuestions.search.failed` | `apps/mobile/src/routes/overview/CommittedVisitNotesReaders.sqlite.test.tsx` |
| `visitQuestions.search.notConfigured` | `apps/mobile/src/routes/overview/SavedVisitQuestionNotes.sqlite.test.tsx` |
| `visitQuestions.search.offline` | `apps/mobile/src/routes/overview/SavedVisitQuestionNotes.sqlite.test.tsx` |
| `visitQuestions.search.unsupported` | `apps/mobile/src/routes/overview/OverviewVisitModelParity.sqlite.test.tsx` |
| `visitQuestions.validation.conflictingRecords` | none |
| `visitQuestions.validation.noEvidence` | none |
| `visitQuestions.validation.unusableClarification` | none |
| `visitQuestions.validation.unverifiedDateOrValue` | none |
| `visitQuestions.workflow.consent.accountRequired` | none |
| `visitQuestions.workflow.insufficientEvidenceBudget` | none |
| `visitQuestions.workflow.providerUnavailable` | none |
| `visitQuestions.workflowResults.consentRequired` | none |
| `visitQuestions.workflowResults.failure.budgetExceeded` | none |
| `visitQuestions.workflowResults.failure.invalidOutput` | none |
| `visitQuestions.workflowResults.failure.needsClarification` | none |
| `visitQuestions.workflowResults.failure.staleEvidence` | none |
| `visitQuestions.workflowResults.failure.unavailable` | none |
| `visitRestore.clarificationsOnly` | none |
| `visitRestore.generatedOnly` | `apps/mobile/src/generatedReports/__tests__/SavedVisitQuestionsPresentation.sqlite.test.tsx` |
| `visitRestore.generationClarificationRestored` | `apps/mobile/src/routes/overview/CommittedVisitNotesReaders.sqlite.test.tsx` |
| `visitRestore.generationRestored` | none |
| `visitRestore.missingSpan` | `apps/mobile/src/routes/__tests__/RecentVisitNoPolicyRetained.sqlite.test.tsx` |
| `visitRestore.missingVersions` | `apps/mobile/src/generatedReports/__tests__/SavedVisitOwnedConversationVisibility.sqlite.test.tsx` |
| `visitRestore.periodRestored` | `apps/mobile/src/generatedReports/__tests__/RecentVisitPolicyDetail.sqlite.test.tsx` |
| `visitRestore.savedScope` | `apps/mobile/src/aiFeatures/integration/__tests__/VisitQuestionCommittedNotes.sqlite.test.tsx` |
| `visitRestore.webNotSaved` | `apps/mobile/src/generatedReports/__tests__/RecentVisitPolicyDetail.sqlite.test.tsx` |
