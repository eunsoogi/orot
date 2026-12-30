// Each word represents a reviewed signal. Repeated words are distinct sites.
// Before adding a listener, review its purpose and exercise every transition.
export const reviewedScreenObservers = {
  // Route keyboard geometry by key window. Keep the timeline packet; park gestures and reads.
  'ios/Navigation/NavigationDockedKeyboard.swift': 'scene scene',
  'ios/Navigation/ScheduleTimelineView.swift': 'scene scene scene scene',
  'src/navigation/useDockedKeyboardPadding.ts': 'phase',
  'src/calendar/useScheduleTimelineDisplay.ts': 'phase scene',
  'src/calendar/useScheduleTimelineRowAdmission.ts': 'phase',
  'src/calendar/useScheduleTimelineViewSession.ts': 'phase',
  'src/calendar/useScheduleTimelineWindow.ts': 'phase',
  // Publish scene ownership, lock epochs and window readiness. No window overlays.
  'ios/OrotMobile/AppDelegate.swift': 'lock lock scene scene scene scene',
  'ios/OrotMobile/ConversationExecutionModule.swift': 'bridge bridge lock lock lock scene',
  // Cancel in-flight protected file reads on lock; leave settled replies unchanged.
  'ios/OrotMobile/ConversationFilePicker.swift': 'lock',
  'ios/OrotMobile/ConversationNativeSceneOwnership.swift': 'scene scene',
  'ios/OrotMobile/DailyReportPresentationReadiness.swift': 'scene scene scene scene scene scene',
  // Protect active photo file work, cleanup, thumbnail reads and selected-page issuance.
  'ios/OrotMobile/ConfirmedConversationPhotoCleanup.swift': 'lock scene',
  'ios/OrotMobile/ConversationStoredPhotoModule.swift': 'lock scene',
  // Resume unpainted work on unlock or when the exact window regains focus.
  'ios/OrotMobile/MedicalDocumentThumbnailReadPort.swift':
    'lock lock lock scene scene scene scene scene scene scene scene',
  'ios/OrotMobile/SelectedEncounterPageModule.swift': 'lock scene',
  'src/ragConversation/conversationStoredPhotos.ts': 'lock',
  // Recheck ownership on return. Resume an unfinished photo only after unlock.
  'src/agent/visitQuestions/conversationSources.ts': 'lock',
  'src/aiFeatures/integration/EvidenceConversationPhoto.tsx': 'pending phase',
  // Cancel unfinished photo analysis on lost access. Keep previously displayed results.
  'src/healthEvidence/conversationPhotoAnalysis.ts': 'lock',
  // Manage workout change delivery, never visibility of confirmed rates.
  'ios/OrotMobile/HealthKitWorkoutChangeObservation.swift': 'lock scene',
  'src/healthkit/foregroundWorkoutObservation.ts': 'lock phase',
  // Diagnostics and test-only probes or approval fixtures. No production content.
  'ios/OrotMobile/CanonicalLiveCallPresenter.swift': 'lock scene',
  'ios/OrotMobile/NavigationRotationProbe.swift': 'scene',
  'ios/OrotMobile/PendingSentPhotoFixture.swift': 'lock',
  'ios/OrotMobile/RecordingMeteringProbeModule.swift': 'scene scene',
  'src/appEntry/coldOverviewTrace.ts': 'phase',
  'src/navigation/navigationVisibilityDiagnostics.ts': 'phase',
  // Live audio, interruption and system-call ownership. Preserve the transcript.
  'ios/OrotMobile/RealtimeVoiceCall.swift': 'lock scene scene scene',
  'ios/OrotMobile/VoiceConversationModule.swift': 'lock scene scene',
  'ios/OrotMobile/VoiceDuplexCallCoordinator.swift': 'scene scene',
  'src/voiceConversation/LiveConversationVoiceEntry.tsx': 'phase',
  'src/voiceConversation/LocalConversationVoiceEntry.tsx': 'phase',
  // Meter permission, playback stop and pending capture only. Never stop ongoing capture.
  'ios/OrotMobile/RecordingMeteringPermission.swift': 'scene scene',
  'ios/OrotMobile/RecordingModule.swift': 'scene scene',
  // Test products only. Read displayed content before and after a return; change no view or data.
  'ios/OrotMobile/RouteResponsivenessObserver.swift': 'scene scene',
  // Transport OS phase and lock events separately. Wait only for missing startup state.
  'src/appEntry/appForeground.ts': 'app app phase phase',
  'src/ragConversation/conversationExecutionNative.ts': 'bridge phase phase',
  'src/storage/nativeProtectedData.ts': 'bridge phase',
  // Admit a new protected action or resume only interrupted reads. Never clear settled data.
  'src/aiFeatures/integration/ownedHealthPatternRoute.ts': 'lock phase',
  'src/aiFeatures/integration/useEvidenceSourceDetailRead.ts': 'pending phase',
  'src/healthkit/WorkoutHeartRateAction.tsx': 'lock phase',
  // Release one deferred read for a committed mirror deletion, only for its current owner.
  // Without that receipt, returning to the app neither clears nor fetches a chart.
  'src/healthkit/recordsObservationCommits.ts': 'phase',
  // Actual protected-data loss retires pending reads and Retry, not settled charts.
  // Ordinary phase events do not change the chart or start another read.
  'src/healthkit/useHealthRecordsMonthRead.ts': 'execution',
  'src/healthkit/useRecordsWorkoutMonthHeartRate.ts': 'execution',
  'src/recording/useRecordingTitleEligibility.ts': 'lock phase',
  'src/routes/overview/OverviewOwnedAnalysisRoute.tsx': 'phase',
  'src/routes/overview/useOverviewProtectedParentActivity.ts': 'execution phase',
  'src/routes/useOverviewPreparationData.ts': 'pending',
  'src/routes/useSettingsSyncDisplayOwner.ts': 'lock phase',
  'src/storage/pendingPresentationRead.ts': 'lock phase',
  // Read the app phase from startup, and end only the preparation that is running when protected
  // data is lost. Changes no view.
  'src/storage/publishedRetentionAdmission.ts': 'app app lock',
  // Close the kept At a Glance connection of a running answer. Nothing displayed changes.
  'src/storage/overviewAnswerReads.ts': 'lock lock',
  // Resume only the eligibility read nominated by an actual committed record
  // change; keep the saved report and refusal text through phase/lock changes.
  'src/routes/overview/useDailyAnalysisPress.ts': 'pending',
  'src/routes/overview/useHealthPatternReadLifetime.ts': 'pending',
  // Resume only the accepted Visit's unfinished final evidence read; keep checked Home cards displayed.
  'src/routes/overview/overviewVisitSettlement.ts': 'pending',
  // Check the actual database, appointment or source owner. Never revoke for a lock.
  'src/aiFeatures/integration/useDailyReportConversationSourcePanel.ts': 'phase',
  'src/aiFeatures/integration/useSavedVisitQuestionsRead.ts': 'phase',
  'src/ragConversation/ArchivedConversationVisitQuestions.tsx': 'phase',
  'src/routes/AppointmentManagementRoute.tsx': 'phase',
  'src/transcription/useTranscriptRead.ts': 'phase',
  // Deliver outstanding URLs, reminders and replies; enforce existing delivery permissions.
  'src/appEntry/RootURLDeliveryHost.tsx': 'phase',
  'src/appointmentReminders/AppointmentReminderDeliveryHost.tsx': 'phase',
  'src/assistantAppearance/GatedReminderDeliveryHost.tsx': 'phase',
  'src/replyNotifications/observeReplyDelivery.ts': 'phase',
  'src/replyNotifications/reconcileReplyPrivacy.ts': 'phase',
  'src/replyNotifications/replyNotificationStorage.ts': 'phase',
  // Update the date or next visit when time advances, without fetching settled events.
  'src/appointments/AppointmentsScreen.tsx': 'phase',
  'src/calendar/useCalendarLinking.ts': 'phase',
  'src/diet/useLocalToday.ts': 'phase',
  'src/routes/useAppOverviewData.ts': 'phase',
  // Announce activity only when visible; guard unfinished appearance loads.
  'src/assistantAppearance/AssistantHeader.tsx': 'phase',
  'src/assistantAppearance/appearanceLoadAttempt.ts': 'lock',
  'src/assistantAppearance/appearanceLoadProtection.ts': 'bridge phase phase',
  // Background backup, scheduled maintenance and recap jobs, independent of presentation.
  'src/backup/useICloudBackup.ts': 'phase',
  'src/healthEvidence/healthContext/quantityDayFillStartup.ts': 'phase',
  // Standalone reads cannot certify scoped authority after protection loss; release the listener in finally.
  'src/healthEvidence/healthContext/readScopedHealthContextAttempt.ts': 'lock',
  // Own one protection listener for an active run; lock retires its original receipt, disposal unsubscribes.
  'src/healthEvidence/healthContext/scopedHealthRun.ts': 'lock',
  'src/storage/useLegacyMemoryMaintenance.ts': 'execution',
  'src/transcription/useRecapRecovery.ts': 'phase',
  // Start the one summary request of a saved report on return. Nothing shown changes.
  'src/carriedSummary/useCarriedSummaryRuns.ts': 'phase',
  // Gate future calendar sync and refresh stale windows. Never gate stored reports or citations.
  'src/calendar/calendarAutoSync.ts': 'phase',
  'src/calendar/useCalendarAccessRecord.ts': 'phase',
  // Reconcile external OS authorization or retry the initial capability check, not saved values.
  'src/dailyReminders/useDailyReminderSettings.ts': 'phase',
  'src/routes/SettingsReplyNotificationSection.tsx': 'phase',
  // Pause a running menu analysis and resume it on return. Cancel only a pending consent tap.
  'src/diet/useDietMenuAnalysisAccess.ts': 'lock phase',
  // Cancel pending analysis, deletion, undo or export. Retain staged selections and consent.
  'src/diet/dietSelectedMealDeletion.ts': 'lock',
  'src/diet/dietUndoStorage.ts': 'lock',
  // Hold started photo work while unreadable or away; never touch what is displayed.
  'src/diet/useDietJobAccess.ts': 'lock phase',
  'src/diet/useDietSelectedMealDeletion.ts': 'phase',
  'src/diet/useMealPhotoExport.ts': 'phase',
  // Gate new file reads and day handoffs. Keep committed meals, photos and tab state.
  'src/diet/useMealPhotoFiles.ts': 'pending',
  'src/diet/dietDayHandoff.ts': 'lock phase',
  'src/diet/useDietDay.ts': 'pending',
  // Restrict new speculative reads and pending decoding; do not discard the rendered card.
  'ios/OrotMobile/MealPhotoCardDecodedImages.swift': 'lock scene',
  // Repeats a photo store that a lock broke, after the unlock; it has no display.
  'ios/OrotMobile/MealPhotoLockWait.swift': 'lock lock scene',
  'src/diet/useDietNeighbourPreparation.ts': 'pending',
  'src/diet/useRecentDietDays.ts': 'memory',
  'src/ragConversation/useStoredConversationPhoto.ts': 'pending',
  // Abort only an unfinished read of the currently selected attachment.
  'src/ragConversation/ConversationLocalFileSources.tsx': 'execution',
  'src/routes/RetainedDietRoot.tsx': 'lock phase',
  // Resume actual commit notifications or unfinished pagination; retain the loaded page.
  'src/generatedReports/useCommittedReportReread.ts': 'lock phase',
  'src/generatedReports/useGeneratedReportAccess.ts': 'lock phase',
  'src/generatedReports/loadReportPresentation.ts': 'pending',
  // Only the unopened Visit source waits for current access; never reload settled content.
  'src/generatedReports/loadSavedVisitRecordsSource.ts': 'pending',
  // Revoke only the in-flight system share. Never withdraw the saved list.
  'src/generatedReports/protectedConversationShare.ts': 'lock phase',
  // Finish animation or measure the actual viewport without rerouting or replacing data.
  'src/medicalAppointments/ClassificationMovingStage.tsx': 'phase',
  'src/navigation/NavigationContentTransition.tsx': 'phase',
  'src/ragConversation/useConversationWorkspaceBounds.ts': 'phase',
  // Keep retained route data separate from gesture eligibility and real owner changes.
  'src/navigation/retainedAccessState.ts': 'phase',
  'src/navigation/useRetainedRouteDataAccess.ts': 'retained',
  // Read again only what a mounted detail or report card could not read: after an unlock or a
  // return. Keep a settled body or still-pending read unchanged; do not renew retired actions.
  'src/storage/unreadDisplay.ts': 'lock lock phase',
  // Retire only a queued scroll frame. On return, check the retained page and focus again.
  'src/memory/SavedMemoryBrowser.tsx': 'phase',
  'src/routes/OverviewPreparedVisits.tsx': 'phase',
  // Suspend in-flight navigation, template, preparation, bookmark and conversation work.
  'src/ragConversation/conversationExecutionLease.ts': 'execution',
  'src/ragConversation/conversationPreparationExecution.ts': 'execution',
  'src/ragConversation/conversationTemplateOwner.ts': 'execution',
  'src/ragConversation/conversationWarmExecutionHandoff.ts': 'execution',
  'src/ragConversation/reportBookmarkOwnership.ts': 'phase',
  'src/ragConversation/semanticVisitQuestionsBookmark.ts': 'execution',
  // Retire only the in-flight typed archived Visit bookmark; retain rendered history and draft.
  'src/ragConversation/explicitVisitQuestionsBookmark.ts': 'lock',
  // Hold an unsavable decision until the app returns. Its question stays shown and is asked once.
  // Wait for the return and the unlock, and hold back a local write until then. Changes no view.
  'src/ragConversation/conversationAppReturn.ts': 'execution execution',
  // Notice a lock or a short leave inside one approved write, which a phase read cannot see.
  // It only sets a flag that rolls the write back until the return. Changes no view.
  'src/ragConversation/carryOutApprovedSave.ts': 'execution',
  // Hold back the save of an arrived photo answer while locked or away. It only sets a flag that
  // rolls the write back until the return. Changes no view.
  'src/ragConversation/photoReplySave.ts': 'execution',
  // Pass the events of one photo transfer on to its lease, without a lock once it was handed over.
  'src/ragConversation/openAcceptedPhotoExecution.ts': 'execution',
  // Retry incomplete inventory or cleanup; reconcile in-memory streaming and pending scroll.
  'src/ragConversation/ConversationSessionsContext.tsx': 'phase',
  'src/ragConversation/useConversationPresentationSnapshot.ts': 'phase',
  'src/ragConversation/useConversationReadingPosition.ts': 'phase',
  'src/ragConversation/useReplyScroll.ts': 'phase',
  // Check a saved question again after a return, only while it has no button. Hides nothing.
  'src/ragConversation/EarlierInterruptedRequest.tsx': 'phase',
  // Suspend work on attachment drafts; keep the preview and menu until explicit removal.
  'src/ragConversation/directPhotoDraftOwner.ts': 'execution phase',
  // Authorize memory operations, protect settings, recover only pending reads or writes.
  'src/ragConversation/useWarmDailyReportMemory.ts': 'phase',
  'src/routes/SettingsDailyReportMemorySection.tsx': 'lock phase',
  'src/routes/recoverMemorySetting.ts': 'lock',
  'src/routes/settingsPermissionContinuation.ts': 'lock phase',
  'src/routes/useAutomaticMemoryPreference.ts': 'lock phase',
  'src/routes/useDailyMemoryActionIntent.ts': 'lock',
  'src/routes/wakeMemoryReadAfterUnlock.ts': 'lock',
  // Stop finishing an unfinished deletion on lock; resume it after unlock. No screen content.
  'src/memory/finishStoppedDeletions.ts': 'lock lock',
  'src/storage/publishedDailyMemorySnapshot.ts': 'lock',
  // Retire old recording menu or title actions, or interrupt a manual detail refresh.
  'src/recording/RecordingDetailActionMenu.tsx': 'lock',
  'src/recording/useRecordingTitleProposal.tsx': 'lock lock phase phase',
  'src/routes/MedicalDocumentDetailRoute.tsx': 'phase',
  'src/routes/RecentRecordingMetadataRefresh.tsx': 'phase',
  // Retain the published report; gate new opens, publication, source and regenerate actions.
  'src/routes/overview/useOverviewDailyDetailActionStamp.ts': 'phase scene',
  'src/routes/overview/dailyReportSceneAdmission.ts': 'bridge execution',
  'src/routes/overview/dailyShellRegistration.ts': 'phase',
  'src/routes/overview/overviewDailyPublication.ts': 'scene',
  'src/routes/overview/readOverviewDailyReport.ts': 'pending',
  // Resume only an interrupted record check; a settled answer is kept as shown.
  'src/routes/overview/useOverviewDailyEligibility.ts': 'pending',
  // Admit only pending History and Recent Changes opens. Settled routes own their contents.
  'src/routes/overview/overviewAllHistoryPresence.ts': 'lock',
  'src/routes/overview/overviewRecentChangesRegistration.ts': 'lock phase',
  // Retire only an open source sheet whose original database/route owner changed.
  'src/routes/overview/useRecentComparisonSourceSheet.tsx': 'phase',
  // Wait for startup, resume unfinished metric work or guard an explicit save retry.
  'src/routes/overview/awaitOverviewWorkoutStartupPhase.ts': 'execution',
  'src/routes/overview/startupCanonicalReportPresentation.ts': 'phase',
  'src/routes/overview/useDeferredOverviewSteps.ts': 'phase',
  'src/routes/overview/useOverviewPossibilityGeneration.ts': 'phase',
  'src/storage/startupMigrationProgress.ts': 'lock',
  // Disarm stale Live decisions and protected tool work. No approval on return.
  'src/voiceConversation/LiveActionConfirmation.tsx': 'phase',
  'src/voiceConversation/liveCommonConversationStartup.ts': 'execution',
  // An app switch expires a decided or unasked write only. The displayed decision
  // stays usable, and a press after the return proves its target again.
  'src/voiceConversation/liveSaveConfirmation.ts': 'phase',
};
