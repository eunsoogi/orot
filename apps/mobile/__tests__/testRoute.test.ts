import { selectTestRoute } from '../e2e/testRoute';

describe('iOS test entry routing', () => {
  it('isolates app-hosted integration tests from all UI probes', () => {
    expect(selectTestRoute({ OROT_TEST_HOST: 'YES' })).toBe('test-host');
    expect(
      selectTestRoute({
        OROT_TEST_HOST: true,
        OROT_TEST_PROFILE: 'speech',
      }),
    ).toBe('test-host');
  });

  it('selects only the explicitly supported profile routes', () => {
    expect(selectTestRoute({})).toBe('core');
    for (const profile of [
      'core',
      'speech',
      'openai-provider',
      'next-visit-questions',
    ]) {
      expect(selectTestRoute({ OROT_TEST_PROFILE: profile })).toBe(profile);
    }
  });

  it('rejects an unknown profile instead of silently running core tests', () => {
    expect(() => selectTestRoute({ OROT_TEST_PROFILE: 'unknown' })).toThrow(
      'Unsupported iOS test profile',
    );
  });

  it('selects the armed Daily Reminder fixture after an OS cold launch', () => {
    const armed = { OROT_TEST_DAILY_REMINDER_HISTORY_COLD_PENDING: 'YES' };
    expect(selectTestRoute(armed)).toBe('daily-reminder-history-retry');
    expect(
      selectTestRoute({
        OROT_TEST_DAILY_REMINDER_HISTORY_COLD_PENDING: 'ready',
      }),
    ).toBe('daily-reminder-history-ready');
    expect(selectTestRoute({ ...armed, OROT_TEST_HOST: 'YES' })).toBe(
      'test-host',
    );
    expect(selectTestRoute({ ...armed, OROT_TEST_PROFILE: 'speech' })).toBe(
      'speech',
    );
    expect(selectTestRoute({ ...armed, OROT_TEST_SCENARIO: 'backup' })).toBe(
      'backup',
    );
    expect(
      selectTestRoute({
        OROT_TEST_DAILY_REMINDER_HISTORY_COLD_PENDING: 'NO',
      }),
    ).toBe('core');
  });

  it('selects explicit capability scenarios while the integration host remains isolated', () => {
    expect(
      selectTestRoute({
        OROT_TEST_SCENARIO: 'notification-permission-preparation',
      }),
    ).toBe('notification-permission-preparation');
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'daily-report-visual' })).toBe(
      'daily-report-visual',
    );
    expect(
      selectTestRoute({ OROT_TEST_SCENARIO: 'conversation-saved-a2ui' }),
    ).toBe('conversation-saved-a2ui');
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'summary-visual' })).toBe(
      'summary-visual',
    );
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'conversation-visual' })).toBe(
      'conversation-visual',
    );
    expect(
      selectTestRoute({ OROT_TEST_SCENARIO: 'conversation-retention' }),
    ).toBe('conversation-retention');
    expect(
      selectTestRoute({
        OROT_TEST_SCENARIO: 'conversation-saved-report-sheet',
      }),
    ).toBe('conversation-saved-report-sheet');
    expect(
      selectTestRoute({
        OROT_TEST_SCENARIO: 'conversation-background-retention',
      }),
    ).toBe('conversation-background-retention');
    expect(
      selectTestRoute({ OROT_TEST_SCENARIO: 'conversation-failure-visual' }),
    ).toBe('conversation-failure-visual');
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'evidence-visual' })).toBe(
      'evidence-visual',
    );
    expect(
      selectTestRoute({ OROT_TEST_SCENARIO: 'ai-feature-visit-questions' }),
    ).toBe('ai-feature-visit-questions');
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'safe-area' })).toBe(
      'safe-area',
    );
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'backup' })).toBe('backup');
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'chart-foundation' })).toBe(
      'chart-foundation',
    );
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'svg-foundation' })).toBe(
      'svg-foundation',
    );
    expect(selectTestRoute({ OROT_TEST_SCENARIO: 'healthkit' })).toBe(
      'healthkit',
    );
    expect(
      selectTestRoute({ OROT_TEST_HOST: 'YES', OROT_TEST_SCENARIO: 'backup' }),
    ).toBe('test-host');
    expect(() => selectTestRoute({ OROT_TEST_SCENARIO: 'unknown' })).toThrow(
      'Unsupported test scenario',
    );
  });

  it('rejects removed diagnostic screens while retaining recording and paged fixture routes', () => {
    for (const scenario of ['apple-workflow', 'rag', 'hybrid-retrieval']) {
      expect(() => selectTestRoute({ OROT_TEST_SCENARIO: scenario })).toThrow(
        'Unsupported test scenario',
      );
    }
    for (const scenario of [
      'automatic-transcription',
      'metering',
      'paged-records',
    ]) {
      expect(selectTestRoute({ OROT_TEST_SCENARIO: scenario })).toBe(scenario);
    }
  });
});
