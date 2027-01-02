export const capabilityScenarios = [
  'assistant-acceptance',
  'assistant-reply-acceptance',
  'reply-focus-native',
  'page-action-places',
  'external-consent',
  'backup',
  'healthkit',
  'blood-pressure',
  'blood-pressure-visual',
  'common-observations',
  'sleep-import',
  'unified-import',
  'calendar',
  'automatic-transcription',
  'metering',
  'paged-records',
  'safe-area',
  'ai-feature-visit-questions',
  'evidence-visual',
  'conversation-visual',
  'conversation-saved-a2ui',
  'conversation-retention',
  'conversation-saved-report-sheet',
  'conversation-background-retention',
  'conversation-lease-release',
  'conversation-failure-visual',
  'summary-visual',
  'daily-report-visual',
  'notification-permission-preparation',
  'daily-reminder-history-ready',
  'daily-reminder-history-retry',
  'local-e5',
  'local-query',
  'provider-selection',
  'route-responsiveness',
  'settings-accounts-layout',
  'settings-scroll-indicator',
  'settings-provider-layout',
  'settings-voice-catalog',
  'visit-questions',
  'openai-tools',
  'chart-foundation',
  'chart-property-foundation',
] as const;

export type TestRoute =
  | 'test-host'
  | 'core'
  | 'speech'
  | 'openai-provider'
  | 'next-visit-questions'
  | 'manual-history-recovery'
  | 'memory-history'
  | (typeof capabilityScenarios)[number];

/** Keep native service tests isolated from UI probe startup and reject unknown test profiles. */
export function selectTestRoute(settings: Record<string, unknown>): TestRoute {
  if (settings.OROT_TEST_HOST === 'YES' || settings.OROT_TEST_HOST === true) {
    return 'test-host';
  }
  const scenario = settings.OROT_TEST_SCENARIO;
  if (scenario !== undefined) {
    if (scenario === 'manual-history-recovery' || scenario === 'memory-history')
      return scenario;
    if (capabilityScenarios.some(candidate => candidate === scenario))
      return scenario as (typeof capabilityScenarios)[number];
    throw new Error('Unsupported test scenario');
  }
  const profile = settings.OROT_TEST_PROFILE;
  if (profile === undefined || profile === 'core') {
    // iOS can cold-launch from a notification without XCTest's original arguments.
    if (settings.OROT_TEST_DAILY_REMINDER_HISTORY_COLD_PENDING === 'ready')
      return 'daily-reminder-history-ready';
    return settings.OROT_TEST_DAILY_REMINDER_HISTORY_COLD_PENDING === 'YES'
      ? 'daily-reminder-history-retry'
      : 'core';
  }
  if (
    profile === 'speech' ||
    profile === 'openai-provider' ||
    profile === 'next-visit-questions'
  ) {
    return profile;
  }
  throw new Error('Unsupported iOS test profile');
}
