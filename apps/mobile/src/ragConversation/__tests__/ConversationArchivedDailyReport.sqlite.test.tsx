import '../../../test-support/mocks/conversationExecution';
import { createDailyReportIdentity } from '@orot/domain';
import { fireEvent, render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { DailyReportSourceSheetScopeProvider } from '../../aiFeatures/integration/DailyReportSourceSheetScope';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { DailyReportSourceResolverContext } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { t } from '../../i18n';
import {
  date,
  setup,
  withoutSummaryRowCheck,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { ConversationMessage } from '../ConversationMessage';
import { dailyConversationReportHeadings } from '../dailyConversationReportTemplate';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';

test('persisted daily metadata uses the canonical report and its exact tap-only source action', async () => {
  const f = await setup();
  const original = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => false,
    isActive: async () => false,
    protectedDataAvailable: async () => true,
    end: () => {},
    subscribe: () => () => {},
  });
  const navigation = createNavigationController('conversation');
  const routeKey = navigation.getSnapshot().currentRoute.key;
  const current = () => navigation.getSnapshot().currentRoute.key === routeKey;
  const owner = Object.assign(current, {
    route: { isCurrent: current, subscribe: navigation.subscribe },
  });
  try {
    const target = {
      identity: createDailyReportIdentity('2026-10-05', 'UTC'),
      runId: 'synthetic-daily-run',
      revision: 3,
    };
    const title = t('dailyReport.title');
    const section = dailyConversationReportHeadings()[0]!;
    const saved = {
      id: 'daily-archive',
      createdAt: date,
      sessionId: 'selected',
      question: 'Synthetic daily report question',
      answer: `# ${title}\n\nSynthetic intro\n\n## ${section}\nSynthetic body.`,
      status: 'complete',
      dailyReport: target,
      citations: [f.personal.reference],
    };
    // Exact old saved row shape; intentionally no modern report lookup on archive paint.
    await f.db.execute(
      'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
      [saved.id, saved.sessionId, saved.createdAt, JSON.stringify(saved)],
    );
    const read = conversationSavedHistoryDisplayOption(async () => ({
      ...f.storage,
      readSessionPresentationMany: (_sessionId, version, ids) =>
        f.display(ids, version),
    }));
    const page = await read(saved.sessionId, 0, new AbortController().signal);
    const [row] = page.rows;
    expect(row).toMatchObject({ kind: 'answer', dailyReport: target });
    const message = savedHistoryTranscript(
      [{ row: row!, questionId: -1, answerId: -2 }],
      [],
    )[1]!;
    expect(message.retainedTurnId).toBeUndefined();
    expect(message.citations).toBeUndefined();
    const resolver = jest.fn(async () => ({ status: 'stale' as const }));
    const onLinkError = jest.fn();
    const onOpenSource = jest.fn();
    const ui = await render(
      <DailyReportSourceResolverContext.Provider value={resolver}>
        <DailyReportSourceSheetScopeProvider owner={owner}>
          <ConversationMessage
            message={message}
            onOpenSource={onOpenSource}
            onLinkError={onLinkError}
          />
        </DailyReportSourceSheetScopeProvider>
      </DailyReportSourceResolverContext.Provider>,
    );
    try {
      expect(ui.getByRole('header', { name: '일일 요약' })).toBeTruthy();
      expect(ui.getByText(section)).toBeTruthy();
      expect(ui.getByText(/2026-10-05/)).toBeTruthy();
      expect(resolver).not.toHaveBeenCalled();
      expect(onOpenSource).not.toHaveBeenCalled();
      expect(ui.queryByTestId(/-saved-citation-0$/)).toBeNull();
      // Hold the production timeout while the test delivers the native layout event.
      jest.useFakeTimers();
      await fireEvent.press(
        ui.getByTestId('rag-conversation-message--2-report-sources'),
      );
      expect(
        ui.getByTestId('conversation-daily-report-source-sheet'),
      ).toBeVisible();
      expect(ui.getByTestId('ai-feature-source-loading')).toBeVisible();
      expect(resolver).not.toHaveBeenCalled();
      await fireEvent(ui.getByTestId('ai-feature-source-detail'), 'layout');
      expect(resolver).toHaveBeenCalledWith(
        target.identity,
        target.runId,
        target.revision,
        expect.any(AbortSignal),
        'presentation',
      );
      // A changed source is reported in the sheet only; the saved report
      // stays with no link error.
      expect(onLinkError).not.toHaveBeenCalled();
      expect(ui.getByTestId('ai-feature-source-unavailable')).toBeVisible();
      expect(ui.getByRole('header', { name: '일일 요약' })).toBeTruthy();
      expect(ui.getByText(section)).toBeTruthy();
      expect(f.sql.length).toBeGreaterThan(0);
      expect(
        f.sql.every(
          query =>
            !/daily_report|symptom_summary_runs|health_observations/i.test(
              withoutSummaryRowCheck(query).replace(
                'EXISTS(SELECT 1 FROM daily_report_revisions d WHERE d.run_id=pins.value)',
                '',
              ),
            ),
        ),
      ).toBe(true);
    } finally {
      await ui.unmount();
      jest.useRealTimers();
    }
  } finally {
    AppState.currentState = original;
    jest.resetAllMocks();
    f.close();
  }
});
