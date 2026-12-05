import { act, render, screen, waitFor } from '@testing-library/react-native';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import {
  conversationDailyReportText,
  dailyReportPresentation,
} from '../../aiFeatures/integration/conversationDailyReportText';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { projectGeneratedSummaryDetail } from '../../generatedReports/summaryDetail';
import { reference } from '../../diseaseHypotheses/taskTestSupport';
import { ConversationMessage } from '../ConversationMessage';
import { possibilityReportTemplate } from '../conversationReportTemplate';
import { DailyReportLookupContext } from '../useDailyReportSectionDisplay';
import {
  daily,
  expectBodyText,
  inside,
  legacyDaily,
} from '../testSupport/reportA2UIFixtures';

/** Chat answers and Records keep the same structure and UI test IDs as the
 * other report screens, on first display and after reopening. */
// A symptom summary keeps main's Records layout without paragraph IDs
// (SavedHealthSummaryPresentation.sqlite.test.tsx), so only the A2UI card is checked.
test.each(['symptom_summary', undefined] as const)(
  'Records shows structured analyses as A2UI with main body IDs (%s), first and reopened',
  async presentation => {
    const detail = projectGeneratedSummaryDetail({
      ...(presentation ? { presentation } : {}),
      hypotheses: [
        {
          title: '합성 제목',
          summary: '합성 건강 정보 요약이에요.',
          uncertainty: '',
          missingData: [],
          supportingEvidence: [reference],
          contraryEvidence: [],
        },
      ],
    });
    for (let open = 0; open < 2; open++) {
      const view = await render(
        <GeneratedReportContent detail={detail} savedReader />,
      );
      if (presentation)
        expect(screen.queryByTestId('generated-report-paragraph-0')).toBeNull();
      else
        expectBodyText(
          'generated-report-paragraph-0',
          '합성 건강 정보 요약이에요.',
        );
      expect(inside('card', '합성 건강 정보 요약이에요.')).toBe(true);
      await view.unmount();
    }
  },
);

test('a Daily Summary gap list keeps its Records ID on the first list Text, first and reopened', async () => {
  for (let open = 0; open < 2; open++) {
    const view = await render(
      <GeneratedReportContent
        detail={{ paragraphs: [], dailyReport: dailyReportPresentation(daily) }}
        savedReader
      />,
    );
    // Sections: takeaway, similar, gap, follow-up.
    expectBodyText('generated-report-paragraph-2', '합성 판단 한계');
    expect(inside('list', '합성 판단 한계')).toBe(true);
    await view.unmount();
  }
});

test('a Disease Possibility answer in chat shows its evidence row and uncertainty list, first and reopened', async () => {
  const template = possibilityReportTemplate();
  const content = [
    `# ${template.title}`,
    ...template.sections.map(
      (heading, index) => `## ${heading}\n합성 가능성 본문 ${index}`,
    ),
  ].join('\n\n');
  // First display carries live references; a reopened archive carries only
  // the saved citation ordinals (the shape conversationSavedHistoryDisplay builds).
  const archived = {
    restoredHistory: true as const,
    savedHistoryDisplayOnly: true as const,
    savedPossibilityNarrative: true as const,
    savedCitations: [{ ordinal: 0, kind: 'personal_record' as const }],
    archivedCitationTarget: {
      sessionId: 'selected',
      sessionVersion: 0,
      turnId: 'synthetic-turn',
      createdAt: '2026-10-05T00:00:00.000Z',
    },
  };
  for (const restored of [{ citations: [reference] }, archived]) {
    const view = await render(
      <ConversationMessage
        message={{ id: 2, role: 'assistant', content, ...restored }}
        showCitations={false}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    expect(inside('card', '합성 가능성 본문 0')).toBe(true);
    expect(inside('row', '근거 기록 1건')).toBe(true);
    expect(inside('list', '합성 가능성 본문 3')).toBe(true);
    await view.unmount();
  }
});

test('an older observation-only Daily Summary in chat shows its evidence row, first, reopened and archived', async () => {
  const legacy = legacyDaily;
  for (const restored of [
    {},
    { restoredHistory: true as const },
    { restoredHistory: true as const, savedHistoryDisplayOnly: true as const },
  ]) {
    const view = await render(
      <DailyReportLookupContext.Provider
        value={{ lookup: async () => legacy } as never}
      >
        <ConversationMessage
          message={{
            id: 3,
            role: 'assistant',
            ...restored,
            content: conversationDailyReportText(legacy),
            dailyReport: {
              identity: legacy.context.identity,
              runId: legacy.runId,
              revision: legacy.revision,
            },
          }}
          showCitations={false}
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
        />
      </DailyReportLookupContext.Provider>,
    );
    await waitFor(() => expect(inside('row', '근거 기록 2건')).toBe(true));
    expect(inside('card', '합성 관측 기록')).toBe(true);
    await view.unmount();
  }
});

test('a failed re-read or another owner clears the Daily Summary chat counts', async () => {
  const message = {
    id: 4,
    role: 'assistant' as const,
    restoredHistory: true as const,
    content: conversationDailyReportText(daily),
    dailyReport: {
      identity: daily.context.identity,
      runId: daily.runId,
      revision: daily.revision,
    },
  };
  const ui = (feature: unknown) => (
    <DailyReportLookupContext.Provider value={feature as never}>
      <ConversationMessage
        message={message}
        showCitations={false}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />
    </DailyReportLookupContext.Provider>
  );
  const view = await render(ui({ lookup: async () => daily }));
  await waitFor(() => expect(inside('row', '근거 기록 2건')).toBe(true));
  // Another owner whose read fails shows no count from the first owner.
  await view.rerender(
    ui({ lookup: () => Promise.reject(new Error('unavailable')) }),
  );
  await waitFor(() => expect(inside('row', '근거 기록 2건')).toBe(false));
  // A stale revision for the same key also clears the count.
  await view.rerender(ui({ lookup: async () => daily }));
  await waitFor(() => expect(inside('row', '근거 기록 2건')).toBe(true));
  await view.rerender(
    ui({ lookup: async () => ({ ...daily, revision: daily.revision + 1 }) }),
  );
  await waitFor(() => expect(inside('row', '근거 기록 2건')).toBe(false));
  expect(inside('list', '합성 판단 한계')).toBe(true);
  await view.unmount();
});

test('a local-data clear or source deletion with the chat open hides old Daily Summary counts until the saved revision is confirmed again', async () => {
  // One long-lived lookup service whose store changes underneath it, as in the app.
  let stored: unknown = daily;
  const lookup = jest.fn(async () => {
    if (stored instanceof Error) throw stored;
    return stored;
  });
  const view = await render(
    <DailyReportLookupContext.Provider value={{ lookup } as never}>
      <ConversationMessage
        message={{
          id: 5,
          role: 'assistant',
          restoredHistory: true,
          content: conversationDailyReportText(daily),
          dailyReport: {
            identity: daily.context.identity,
            runId: daily.runId,
            revision: daily.revision,
          },
        }}
        showCitations={false}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />
    </DailyReportLookupContext.Provider>,
  );
  const row = () => inside('row', '근거 기록 2건');
  await waitFor(() => expect(row()).toBe(true));
  // Without a committed change nothing re-reads, so a transient store error
  // cannot remove counts that the same revision already confirmed.
  stored = new Error('transient');
  expect(lookup).toHaveBeenCalledTimes(1);
  // A new or cleared store: the counts disappear at once and stay hidden.
  stored = { status: 'missing' };
  await act(() => notifyLocalDataCleared());
  expect(row()).toBe(false);
  await waitFor(() => expect(lookup).toHaveBeenCalledTimes(2));
  expect(row()).toBe(false);
  expect(inside('list', '합성 판단 한계')).toBe(true);
  // A source deletion with a failed re-read also keeps them hidden.
  stored = new Error('unavailable');
  await act(() => notifyLocalSourceDeleted());
  await waitFor(() => expect(lookup).toHaveBeenCalledTimes(3));
  expect(row()).toBe(false);
  // Only a confirmed saved revision brings them back.
  stored = daily;
  await act(() => notifyLocalSourceDeleted());
  await waitFor(() => expect(row()).toBe(true));
  await view.unmount();
});
