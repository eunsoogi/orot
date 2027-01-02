import { routesGeneratedRecordsEnabled } from './routesGeneratedRecordsSelection';
import type { TestRoute } from './testRoute';
import { retainedVisitObservationEnabled } from './retainedVisitObservation';

/** A single test bundle retains each capability's original probe without rebuilding between scenarios. */
export function registerCapabilityTestEntry(
  route: TestRoute,
  settings: Readonly<Record<string, unknown>> = {},
): boolean {
  switch (route) {
    case 'assistant-acceptance':
      // Mount the real app and its production appearance gate in the owned test container.
      require('./assistantAcceptanceEntry');
      break;
    case 'assistant-reply-acceptance':
      // The synthetic tap is queued through the native inbox before the real app gate mounts.
      require('./assistantReplyAcceptanceEntry');
      break;
    case 'reply-focus-native':
      // Inspect production transcript geometry using synthetic reply identities only.
      require('./replyFocusNativeProbeEntry');
      break;
    case 'page-action-places':
      // Production pages with synthetic data, for the real frames of their actions.
      require('./pageActionPlacesProbeEntry').registerPageActionPlacesProbe(
        settings,
      );
      break;
    case 'external-consent':
      // The production consent with synthetic names; it stores and sends nothing.
      require('./externalConsentProbeEntry').registerExternalConsentProbe(
        settings,
      );
      break;
    case 'backup':
      require('./backupProbeEntry');
      break;
    case 'healthkit':
      require('./healthkitProbeEntry');
      break;
    case 'blood-pressure':
      require('./bloodPressureProbeEntry');
      break;
    case 'blood-pressure-visual':
      require('./bloodPressureVisualProbeEntry');
      break;
    case 'common-observations':
      require('./commonObservationsProbeEntry');
      break;
    case 'sleep-import':
      require('./sleepImportProbeEntry');
      break;
    case 'unified-import':
      require('./unifiedImportProbeEntry');
      break;
    case 'calendar':
      require('./calendarProbeEntry');
      break;
    case 'automatic-transcription':
      require('./automaticTranscriptionProbeEntry');
      break;
    case 'metering':
      require('./microphoneMeteringProbeEntry');
      break;
    case 'paged-records':
      require('./pagedRecordsProbeEntry');
      break;
    case 'safe-area':
      require('./safeAreaProbeEntry');
      break;
    case 'ai-feature-visit-questions':
      // Keep the observer bound to the real retained editor only for this opt-in scenario.
      if (routesGeneratedRecordsEnabled(settings))
        require('./routesGeneratedRecordsProbeEntry');
      else if (retainedVisitObservationEnabled(settings))
        require('./nextVisitQuestionsProbeEntry');
      else require('./aiFeatureVisitQuestionsProbeEntry');
      break;
    case 'evidence-visual':
      require('./evidenceVisualProbeEntry');
      break;
    case 'conversation-saved-a2ui':
      require('./conversationSavedA2UIEntry');
      break;
    case 'conversation-visual':
      require('./conversationVisualProbeEntry').registerConversationVisualProbe(
        false,
      );
      break;
    case 'conversation-saved-report-sheet':
      require('./conversationSavedReportSheetEntry');
      break;
    case 'conversation-retention':
      require('./conversationRetentionProbeEntry');
      break;
    case 'conversation-background-retention':
      // The shared scenario keeps both explicitly opted-in diagnostic entries.
      if (settings.OROT_TEST_VISIT_RETRY_LIFECYCLE === 'YES')
        require('./conversationVisitRetryLifecycleProbeEntry').registerVisitRetryLifecycleProbe(
          settings.OROT_TEST_VISIT_RETRY_RELEASE === '1',
        );
      else if (settings.OROT_TEST_BACKGROUND_ROUTING === '1')
        require('./conversationBackgroundRoutingProbeEntry');
      else require('./conversationBackgroundRetentionProbeEntry');
      break;
    case 'conversation-lease-release':
      require('./conversationLeaseReleaseProbeEntry');
      break;
    case 'conversation-failure-visual':
      require('./conversationVisualProbeEntry').registerConversationVisualProbe(
        true,
      );
      break;
    case 'summary-visual':
      require('./summaryVisualProbeEntry');
      break;
    case 'notification-permission-preparation':
      require('./notificationPermissionPreparationEntry');
      break;
    case 'daily-reminder-history-ready':
    case 'daily-reminder-history-retry':
      require('./dailyReminderHistoryRetryEntry').registerDailyReminderHistoryFixture(
        route === 'daily-reminder-history-retry',
      );
      break;
    case 'daily-report-visual':
      if (settings.OROT_DAILY_RECOVERY === 'synthetic')
        require('./dailyRecoveryNativeProbeEntry');
      else require('./dailyReportVisualProbeEntry');
      break;
    case 'local-e5':
      require('./localE5EmbeddingProbeEntry');
      break;
    case 'local-query':
      require('./localRecordQueryProbeEntry');
      break;
    case 'provider-selection':
      require('./providerSelectionProbeEntry');
      break;
    case 'route-responsiveness':
      // Real App routes over synthetic rows; observation still needs its own opt-in.
      require('./routeResponsivenessEntry').registerRouteResponsiveness(
        settings,
      );
      break;
    case 'settings-scroll-indicator':
      require('./settingsScrollIndicatorProbeEntry');
      break;
    case 'settings-accounts-layout':
      require('./settingsAccountsLayoutProbeEntry');
      break;
    case 'settings-provider-layout':
      if (settings.OROT_SETTINGS_CONSENT === 'synthetic')
        require('./settingsConsentNativeProbeEntry');
      else
        require('./settingsProviderLayoutProbeEntry').registerSettingsProviderLayoutProbe(
          settings.OROT_TEST_REACT_NAVIGATION_RAIL === 'YES' ||
            settings.OROT_TEST_REACT_NAVIGATION_RAIL === true
            ? 'react-rail'
            : 'standard',
        );
      break;
    case 'settings-voice-catalog':
      require('./settingsProviderLayoutProbeEntry').registerSettingsProviderLayoutProbe(
        'voice-catalog',
      );
      break;
    case 'visit-questions':
      require('./visitQuestionsProbeEntry');
      break;
    case 'openai-tools':
      require('./openaiToolsProviderProbeEntry');
      break;
    case 'chart-foundation':
      require('./chartFoundationEntry');
      break;
    case 'chart-property-foundation':
      require('./chartPropertyFoundationEntry');
      break;
    default:
      return false;
  }
  return true;
}
