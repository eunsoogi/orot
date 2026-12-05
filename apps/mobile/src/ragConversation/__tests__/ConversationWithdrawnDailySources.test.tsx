import { render, screen } from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { DailyReportSourceResolverContext } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { ConversationMessage } from '../ConversationMessage';
import { archivedCaptions } from '../ConversationSources';

/** An archived Daily Summary answer whose cited source was deleted (#3158)
 * keeps its remaining citations openable one by one; the grouped button
 * would reopen the removed report. */
test.each([
  ['withdrawn', 0, false, 2],
  ['all withdrawn', 0, false, 0],
  ['intact', 2, true, 2],
] as const)(
  'an archived Daily Summary answer (%s) shows the right source control',
  async (_case, count, grouped, remaining) => {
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
            ...(remaining
              ? {
                  savedCitations: [
                    { ordinal: 1, kind: 'personal_record' as const },
                    { ordinal: 2, kind: 'personal_record' as const },
                    {
                      ordinal: 3,
                      kind: 'personal_record' as const,
                      date: '2035-01-01',
                    },
                  ].slice(0, remaining && remaining + 1),
                }
              : {}),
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
    ).toBe(!grouped && remaining > 0);
    if (!grouped && remaining)
      // Untitled sources of one kind get distinct visible and spoken names.
      expect(
        [0, 1].map(
          index =>
            screen.getByTestId(`rag-conversation-message-5-citation-${index}`)
              .props.accessibilityLabel,
        ),
      ).toEqual(['건강 기록 1', '건강 기록 2']);
    expect(resolve).not.toHaveBeenCalled();
    await view.unmount();
  },
);

test('archived sources sharing a name are told apart by saved date, then position', () => {
  const citations = [
    { ordinal: 0, kind: 'personal_record' as const, date: '2035-01-01' },
    { ordinal: 1, kind: 'personal_record' as const, date: '2035-01-01' },
    { ordinal: 2, kind: 'personal_record' as const, date: '2035-01-02' },
    { ordinal: 3, kind: 'reviewed_memory' as const },
    { ordinal: 4, kind: 'personal_record' as const, title: '같은 이름' },
    { ordinal: 5, kind: 'personal_record' as const, title: '같은 이름' },
  ];
  expect(archivedCaptions(citations)).toEqual([
    '건강 기록 · 2035-01-01 1',
    '건강 기록 · 2035-01-01 2',
    '건강 기록 · 2035-01-02',
    expect.not.stringMatching(/ \d+$/u),
    '같은 이름 5',
    '같은 이름 6',
  ]);
});

test('a generated name never repeats a saved title', () => {
  const visit = (title: string, ordinal: number) => ({
    ordinal,
    kind: 'personal_record' as const,
    title,
  });
  for (const citations of [
    [visit('진료 안내', 0), visit('진료 안내', 1), visit('진료 안내 1', 2)],
    [visit('진료 안내 2', 0), visit('진료 안내', 1), visit('진료 안내', 2)],
    [
      { ...visit('진료 안내', 0), date: '2035-01-01' },
      { ...visit('진료 안내', 1), date: '2035-01-01' },
      visit('진료 안내 · 2035-01-01', 2),
      visit('진료 안내 · 2035-01-01 1', 3),
    ],
  ]) {
    const names = archivedCaptions(citations);
    expect(new Set(names).size).toBe(citations.length);
    // A saved title no other source shares is shown as saved.
    for (const { title } of citations)
      if (citations.filter(other => other.title === title).length === 1)
        expect(names).toContain(title);
  }
});
