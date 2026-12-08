import { render, screen, within } from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import { reportA2UISurfaceTestID } from '../../ragConversation/ReportA2UISection';
import type { HealthSummaryResult } from '../../ragConversation/healthSummary';
import { possibilityReportTemplate } from '../../ragConversation/conversationReportTemplate';
import { reference } from '../../diseaseHypotheses/taskTestSupport';
import { savedHealthSummary } from '../../ragConversation/testSupport/reportA2UIFixtures';

const ref = (recordId: string) => ({ source: 'health_observation', recordId });
/** Synthetic saved Daily Summary: key point with two sources, a follow-up and
 * one failed source, which is the report's own gap. */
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
      {
        text: '합성 핵심 요약',
        sourceReferences: [ref('a'), ref('b')],
        focus: 'takeaway',
      },
      {
        text: '합성 내일 할 일',
        sourceReferences: [ref('a')],
        focus: 'follow_up',
      },
    ],
    followUpQuestions: [],
    coverage: [
      { source: 'health_observation', status: 'failed', limitationCodes: [] },
    ],
  },
} as unknown as Extract<OverviewDailyReportState, { status: 'saved' }>['value'];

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
        missingData: ['합성 빠진 기록'],
        supportingEvidence: [reference],
        contraryEvidence: [],
      },
    ],
    savedSummary: savedHealthSummary,
  },
};

const template = possibilityReportTemplate();
const possibility = {
  paragraphs: [],
  conversationPossibility: {
    title: template.title,
    sections: template.sections.map((title, index) => ({
      title,
      content: `합성 가능성 구간 ${index + 1}`,
    })),
  },
  conversationSources: {
    target: {} as never,
    citations: [{ ordinal: 0 }, { ordinal: 1 }] as never,
  },
};

function dailyWidget(read: OverviewDailyReportState) {
  return (
    <OverviewRetainedDailyWidget
      read={read}
      busy={false}
      disabled={false}
      onCreate={jest.fn()}
      dailyReportSources={undefined}
      canAct={() => true}
      invalidate={jest.fn()}
    />
  );
}

function summaryWidget(
  state: 'settled' | 'empty' | 'loading' | 'error',
  result = summary,
) {
  return (
    <OverviewArtifactWidget
      intent="health-summary"
      onCreate={jest.fn()}
      state={
        state === 'settled'
          ? {
              status: 'settled',
              artifact: {
                summary: {
                  result,
                  onOpenSource: jest.fn(),
                  onLinkError: jest.fn(),
                },
              },
            }
          : { status: state }
      }
    />
  );
}

function possibilityWidget(
  state: 'ready' | 'empty' | 'loading' | 'error',
  detail = possibility,
) {
  return (
    <OverviewPossibilityArtifact
      artifact={
        state === 'ready'
          ? { state, detail, canCreate: true, create: jest.fn() }
          : { state, canCreate: true, create: jest.fn() }
      }
    />
  );
}

/** Inside the widget, a structure node of this kind holds every listed text. */
function expectNode(widget: string, kind: string, texts: (string | RegExp)[]) {
  const nodes = within(screen.getByTestId(widget)).getAllByTestId(
    `conversation-a2ui-${kind}`,
  );
  expect(
    nodes.some(node =>
      texts.every(text => within(node).queryByText(text) !== null),
    ),
  ).toBe(true);
  // Each structure node sits inside a result surface of this widget.
  expect(
    within(screen.getByTestId(widget)).getAllByTestId(reportA2UISurfaceTestID)
      .length,
  ).toBeGreaterThan(0);
}

const cases = [
  {
    name: 'Daily Summary',
    widget: 'overview-artifact-daily-report',
    element: () => dailyWidget({ status: 'saved', value: daily }),
    card: ['오늘의 핵심', '합성 핵심 요약'],
    row: [/근거 기록 2건/],
    list: [/건강 측정/],
  },
  {
    name: 'Health Record Summary',
    widget: 'overview-artifact-health-summary',
    element: () => summaryWidget('settled'),
    card: ['합성 수면', '합성 수면 요약'],
    // The reading layout keeps each count as one wrapping unit.
    row: ['뒷받침 근거 1개', '반대 근거 0개'],
    list: ['합성 불확실성', '합성 빠진 기록'],
  },
  {
    name: 'Disease Possibility',
    widget: 'overview-possibility-artifact',
    element: () => possibilityWidget('ready'),
    card: [template.sections[0]!, '합성 가능성 구간 1'],
    row: [/근거 기록 2건/],
    list: ['합성 가능성 구간 4'],
  },
] as const;

test.each(cases)(
  'At a Glance $name widget renders its result as A2UI Card, Row and List, also after reopening',
  async ({ widget, element, card, row, list }) => {
    for (let open = 0; open < 2; open++) {
      const view = await render(element());
      expectNode(widget, 'card', [...card]);
      expectNode(widget, 'row', [...row]);
      expectNode(widget, 'list', [...list]);
      await view.unmount();
    }
  },
);

test('the health source opener stays a native control outside the surface', async () => {
  await render(summaryWidget('settled'));
  const surface = screen.getByTestId(reportA2UISurfaceTestID);
  expect(
    within(surface).queryByRole('button', { name: /원문 근거 열기/ }),
  ).toBeNull();
  expect(screen.getByRole('button', { name: /원문 근거 열기/ })).toBeVisible();
});

test.each(['empty', 'loading', 'error'] as const)(
  'a %s widget state never renders a success surface',
  async status => {
    const view = await render(
      <>
        {dailyWidget({ status })}
        {summaryWidget(status)}
        {possibilityWidget(status)}
      </>,
    );
    expect(screen.queryAllByTestId(reportA2UISurfaceTestID)).toHaveLength(0);
    expect(screen.queryAllByTestId('conversation-a2ui-card')).toHaveLength(0);
    expect(screen.queryByText('합성 핵심 요약')).toBeNull();
    expect(screen.queryByText('합성 수면 요약')).toBeNull();
    expect(screen.queryByText('합성 가능성 구간 1')).toBeNull();
    if (status === 'error')
      expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
    await view.unmount();
  },
);

test('without evidence or sections the widgets show no evidence row, value or surface', async () => {
  const view = await render(
    <>
      {summaryWidget('settled', { ...summary, analysis: { hypotheses: [] } })}
      {possibilityWidget('ready', {
        ...possibility,
        conversationSources: undefined as never,
      })}
    </>,
  );
  expect(
    within(
      screen.getByTestId('overview-artifact-health-summary'),
    ).queryAllByTestId(reportA2UISurfaceTestID),
  ).toHaveLength(0);
  expect(screen.queryAllByTestId('conversation-a2ui-row')).toHaveLength(0);
  expect(screen.queryByText(/근거 기록 \d+건|뒷받침 근거/)).toBeNull();
  await view.unmount();
});
