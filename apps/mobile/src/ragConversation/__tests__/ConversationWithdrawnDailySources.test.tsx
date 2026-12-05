import { render, screen } from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { DailyReportSourceResolverContext } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { ConversationMessage } from '../ConversationMessage';

/** An archived Daily Summary answer whose cited source was deleted (#3158)
 * keeps its remaining citations openable one by one; the grouped button
 * would reopen the removed report. */
test.each([
  ['withdrawn', 0, false],
  ['intact', 2, true],
] as const)(
  'an archived Daily Summary answer (%s) shows the right source control',
  async (_case, count, grouped) => {
    const resolve = jest.fn();
    const view = await render(
      <DailyReportSourceResolverContext.Provider value={resolve}>
        <ConversationMessage
          message={{
            id: 5,
            role: 'assistant',
            content: '합성 일일 답변',
            restoredHistory: true,
            savedHistoryDisplayOnly: true,
            dailyReport: {
              identity: createDailyReportIdentity('2035-01-01', 'UTC'),
              runId: 'synthetic-run',
              revision: 1,
            },
            archivedCitationTarget: {
              sessionId: 'selected',
              sessionVersion: 0,
              turnId: 'synthetic-turn',
              createdAt: '2035-01-01T12:00:00.000Z',
            },
            savedCitations: [
              { ordinal: 1, kind: 'personal_record' },
              { ordinal: 2, kind: 'personal_record' },
            ],
            savedCitationSourceCount: count,
          }}
          showCitations
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
        />
      </DailyReportSourceResolverContext.Provider>,
    );
    expect(
      screen.queryByTestId('rag-conversation-message-5-report-sources') !==
        null,
    ).toBe(grouped);
    expect(
      screen.queryByTestId('rag-conversation-message-5-citation-0') !== null,
    ).toBe(!grouped);
    expect(resolve).not.toHaveBeenCalled();
    await view.unmount();
  },
);
