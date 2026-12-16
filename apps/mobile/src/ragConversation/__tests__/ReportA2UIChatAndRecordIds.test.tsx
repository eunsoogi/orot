import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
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
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { ConversationMessage } from '../ConversationMessage';
import { possibilityReportTemplate } from '../conversationReportTemplate';
import {
  dailyReportSectionDisplay,
  useSavedCountVisibility,
} from '../dailyReportSectionDisplay';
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

test('a Disease Possibility answer in chat shows its uncertainty list without a duplicate evidence count, first and reopened', async () => {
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
    expect(inside('row', '근거 기록 1건')).toBe(false);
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
          dailyReportSections: dailyReportSectionDisplay(legacy),
        }}
        showCitations={false}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    await waitFor(() => expect(inside('row', '근거 기록 2건')).toBe(false));
    expect(inside('card', '합성 관측 기록')).toBe(true);
    await view.unmount();
  }
});

test('a Daily Summary chat shows its saved layout without any read; source deletion still retires its internal section evidence without displaying counts', async () => {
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
    dailyReportSections: dailyReportSectionDisplay(daily),
  };
  for (const notify of [
    () => notifyLocalDataCleared(),
    () => notifyLocalSourceDeleted(),
  ]) {
    const visibility = await renderHook(() => useSavedCountVisibility(true));
    const counted = message.dailyReportSections.find(
      section => section.evidenceCount === 2,
    )!;
    expect(visibility.result.current(counted)).toBe(true);
    const view = await render(
      <ConversationMessage
        message={message}
        showCitations={false}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    // Shown at once from the saved layout: no lookup service exists here.
    expect(inside('row', '근거 기록 2건')).toBe(false);
    expect(inside('list', '합성 판단 한계')).toBe(true);
    await act(() => notify());
    expect(visibility.result.current(counted)).toBe(false);
    expect(inside('row', '근거 기록 2건')).toBe(false);
    expect(inside('list', '합성 판단 한계')).toBe(true);
    await view.unmount();
    await visibility.unmount();
  }
  // A deletion naming other records keeps the counts; one naming this
  // answer's saved source hides only the section it backs.
  const visibility = await renderHook(() => useSavedCountVisibility(true));
  const counted = message.dailyReportSections.find(
    section => section.evidenceCount === 2,
  )!;
  const view = await render(
    <ConversationMessage
      message={message}
      showCitations={false}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  // An unrelated HealthKit observation and an unrelated recording (a local
  // source deletion names its removed records in the notice details).
  await act(() => notifyLocalSourceDeleted('healthkit', new Set(['other'])));
  await act(() =>
    notifyLocalSourceDeleted('local', undefined, {
      sourceRecordIds: new Set(['recording', 'transcript']),
    }),
  );
  // A failed or rolled-back delete committed nothing; evidence stays current.
  await act(() =>
    notifyLocalSourceDeleted('local', undefined, {
      sourceRecordIds: new Set(),
    }),
  );
  expect(visibility.result.current(counted)).toBe(true);
  expect(inside('row', '근거 기록 2건')).toBe(false);
  await act(() =>
    notifyLocalSourceDeleted('local', undefined, {
      sourceRecordIds: new Set(['b']),
    }),
  );
  expect(inside('row', '근거 기록 2건')).toBe(false);
  expect(inside('card', '합성 핵심 판단')).toBe(true);
  await view.unmount();
  await visibility.unmount();
  // An older answer saved without a layout keeps its heading lists only.
  const older = { ...message, dailyReportSections: undefined };
  const olderView = await render(
    <ConversationMessage
      message={older}
      showCitations={false}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  expect(screen.queryAllByTestId('conversation-a2ui-row')).toHaveLength(0);
  expect(inside('list', '합성 판단 한계')).toBe(true);
  await olderView.unmount();
});
