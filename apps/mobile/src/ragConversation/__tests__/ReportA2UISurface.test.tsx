import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { ConversationMessageText } from '../ConversationMessageText';
import { HealthSummaryCard } from '../HealthSummaryCard';
import { reportA2UISurfaceTestID } from '../ReportA2UISection';
import type { HealthSummaryResult } from '../healthSummary';
import { possibilityReportTemplate } from '../conversationReportTemplate';
import { conversationDailyReportText } from '../../aiFeatures/integration/conversationDailyReportText';
import { DailyReportSavedSection } from '../../aiFeatures/integration/DailyReportSavedSection';
import type { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
type Saved = Extract<
  Awaited<ReturnType<ReturnType<typeof createDailyReportFeature>['lookup']>>,
  { status: 'saved' }
>;
const daily = {
  status: 'saved',
  runId: 'synthetic-run',
  revision: 1,
  context: {
    identity: createDailyReportIdentity('2026-11-09', 'Asia/Seoul'),
    generationCutoff: '2026-11-09T03:00:00Z',
  },
  report: {
    generatedAt: '2026-11-09T03:01:00Z',
    focusedPresentation: true,
    observations: [],
    supportedContext: [
      { text: '합성 핵심 요약', sourceReferences: [], focus: 'takeaway' },
      { text: '합성 내일 할 일', sourceReferences: [], focus: 'follow_up' },
    ],
    followUpQuestions: [],
    coverage: [],
  },
} as unknown as Saved;
const summary: HealthSummaryResult = {
  reference: {
    summaryId: 'synthetic',
    window: {
      fromInclusive: '2026-10-01',
      toExclusive: '2026-10-08',
      timeZone: 'UTC',
    },
  },
  analysis: {
    hypotheses: [
      {
        title: '합성 수면',
        summary: '합성 수면 요약',
        uncertainty: '합성 불확실성',
        missingData: [],
        supportingEvidence: [reference],
        contraryEvidence: [],
      },
    ],
    savedSummary: {
      status: 'saved',
      id: 'synthetic-saved',
      createdAt: '2026-10-08T00:00:00Z',
      modelName: 'synthetic',
    },
  },
};
const template = possibilityReportTemplate();
const possibilityText = [
  `# ${template.title}`,
  ...template.sections.flatMap((title, index) => [
    `## ${title}`,
    `합성 가능성 구간 ${index + 1}`,
  ]),
].join('\n\n');
function expectSurfacesWith(texts: readonly (string | RegExp)[]) {
  const surfaces = screen.getAllByTestId(reportA2UISurfaceTestID);
  for (const text of texts)
    expect(
      surfaces.some(surface => within(surface).queryByText(text) !== null),
    ).toBe(true);
}
describe('Conversation results', () => {
  test('a Disease Possibility answer renders each section with A2UI', async () => {
    await render(
      <ConversationMessageText
        content={possibilityText}
        user={false}
        assistantFormat="report-capable"
      />,
    );
    expect(screen.getAllByTestId(reportA2UISurfaceTestID)).toHaveLength(
      template.sections.length,
    );
    expectSurfacesWith(['합성 가능성 구간 1', '합성 가능성 구간 5']);
  });
  test('a Daily Summary answer renders with A2UI', async () => {
    await render(
      <ConversationMessageText
        content={conversationDailyReportText(daily)}
        user={false}
        assistantFormat="report-capable"
      />,
    );
    expectSurfacesWith(['합성 핵심 요약', '합성 내일 할 일']);
  });
  test('a Health Record Summary card renders with A2UI', async () => {
    await render(
      <HealthSummaryCard
        result={summary}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    expectSurfacesWith(['합성 수면 요약', '합성 불확실성']);
  });
  test('a reopened Daily Summary in its route renders with A2UI', async () => {
    const feature = {
      lookup: jest.fn(async () => daily),
    } as unknown as ReturnType<typeof createDailyReportFeature>;
    for (let open = 0; open < 2; open++) {
      const view = await render(
        <DailyReportSavedSection
          saved={daily}
          feature={feature}
          onChat={jest.fn()}
          onStale={jest.fn()}
        />,
      );
      expectSurfacesWith(['합성 핵심 요약', '합성 내일 할 일']);
      await view.unmount();
    }
  });
});
describe('saved report reader, reopened', () => {
  test.each([
    [
      'Daily Summary',
      {
        paragraphs: [],
        dailyReport: {
          title: '합성',
          sections: [{ title: '오늘의 핵심', content: '합성 핵심 요약' }],
        },
      },
      ['합성 핵심 요약'],
    ],
    [
      'Disease Possibility',
      {
        paragraphs: [],
        conversationPossibility: {
          title: template.title,
          sections: template.sections.map((title, index) => ({
            title,
            content: `합성 가능성 구간 ${index + 1}`,
          })),
        },
      },
      ['합성 가능성 구간 1'],
    ],
  ])('%s renders with A2UI each time it opens', async (_, detail, texts) => {
    for (let open = 0; open < 2; open++) {
      const view = await render(
        <GeneratedReportContent detail={detail} savedReader />,
      );
      expectSurfacesWith(texts);
      await view.unmount();
    }
  });
  test('Health Record Summary opens only authorized saved sources outside the A2UI body', async () => {
    const detail = (supporting: number) => ({
      paragraphs: [],
      analysis: {
        presentation: 'symptom_summary' as const,
        hypotheses: [
          {
            ...summary.analysis.hypotheses[0]!,
            supportingEvidence: Array(supporting).fill(reference),
          },
        ],
      },
    });
    const target = {
      turnId: 'synthetic',
      createdAt: '2026-10-08',
      standaloneSummaryRevision: 'synthetic-revision',
    };
    const citation = {
      ordinal: 7,
      kind: 'personal_record' as const,
      title: '합성 수면 기록',
    };
    const onOpenCitation = jest.fn();
    for (let open = 0; open < 2; open++) {
      const view = await render(
        <GeneratedReportContent
          detail={{
            ...detail(1),
            conversationSources: { target, citations: [citation] },
          }}
          savedReader
          onOpenCitation={onOpenCitation}
        />,
      );
      expectSurfacesWith(['합성 수면 요약']);
      const id = 'generated-report-source-citation-0';
      for (const surface of screen.getAllByTestId(reportA2UISurfaceTestID)) {
        expect(within(surface).queryByTestId(id)).toBeNull();
        expect(within(surface).queryByText(/뒷받침 근거/)).toBeNull();
      }
      await fireEvent.press(
        within(screen.getByTestId('rag-conversation-sources')).getByTestId(id),
      );
      expect(onOpenCitation).toHaveBeenLastCalledWith(
        { target, ordinal: 7 },
        citation,
      );
      await view.unmount();
    }
    for (const supporting of [0, 1]) {
      const view = await render(
        <GeneratedReportContent
          detail={detail(supporting)}
          savedReader
          onOpenCitation={onOpenCitation}
        />,
      );
      expectSurfacesWith(['합성 수면 요약']);
      expect(screen.queryByTestId('rag-conversation-sources')).toBeNull();
      await view.unmount();
    }
    expect(onOpenCitation).toHaveBeenCalledTimes(2);
  });
  test('Health Record Summary card in the saved reader renders with A2UI', async () => {
    await render(
      <HealthSummaryCard
        result={summary}
        presentation="reader"
        showCitations={false}
        onOpenSource={() => {}}
        onLinkError={() => {}}
      />,
    );
    expectSurfacesWith(['합성 수면 요약']);
  });
});
