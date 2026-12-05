import { render, screen, waitFor } from '@testing-library/react-native';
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
  for (const restored of [{}, { restoredHistory: true as const }]) {
    const view = await render(
      <ConversationMessage
        message={{
          id: 2,
          role: 'assistant',
          content,
          ...restored,
          citations: [reference],
        }}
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

test('an older observation-only Daily Summary in chat shows its evidence row, first and reopened', async () => {
  const legacy = legacyDaily;
  for (const restored of [{}, { restoredHistory: true as const }]) {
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
