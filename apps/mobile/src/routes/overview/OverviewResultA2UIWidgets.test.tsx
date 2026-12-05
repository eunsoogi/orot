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

/** Synthetic saved Daily Summary with a key point and a follow-up. */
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
  },
};

const possibility = {
  paragraphs: [],
  conversationPossibility: {
    title: possibilityReportTemplate().title,
    sections: possibilityReportTemplate().sections.map((title, index) => ({
      title,
      content: `합성 가능성 구간 ${index + 1}`,
    })),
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

/** Every listed text must sit inside an A2UI surface of this widget. */
function expectA2UI(widgetTestID: string, texts: readonly string[]) {
  const widget = within(screen.getByTestId(widgetTestID));
  const surfaces = widget.getAllByTestId(reportA2UISurfaceTestID);
  for (const text of texts)
    expect(
      surfaces.some(surface => within(surface).queryByText(text) !== null),
    ).toBe(true);
  return surfaces;
}

test('At a Glance Daily Summary widget renders its saved result with A2UI, also after reopening', async () => {
  const view = await render(dailyWidget({ status: 'saved', value: daily }));
  const [key] = expectA2UI('overview-artifact-daily-report', [
    '합성 핵심 요약',
    '합성 내일 할 일',
  ]);
  // The key point is framed as a card; headings stay native app headers.
  expect(within(key!).getByText('합성 핵심 요약')).toBeVisible();
  expect(screen.getByRole('header', { name: '오늘의 핵심' })).toBeVisible();
  await view.unmount();
  const reopened = await render(dailyWidget({ status: 'saved', value: daily }));
  expectA2UI('overview-artifact-daily-report', ['합성 핵심 요약']);
  await reopened.unmount();
});

test('At a Glance Health Record Summary widget renders its result with A2UI and keeps sources native', async () => {
  const view = await render(summaryWidget('settled'));
  const [surface] = expectA2UI('overview-artifact-health-summary', [
    '합성 수면 요약',
    '합성 불확실성',
    '합성 빠진 기록',
  ]);
  // The source opener stays an app control outside the surface.
  expect(
    within(surface!).queryByRole('button', { name: /원문 근거 열기/ }),
  ).toBeNull();
  expect(screen.getByRole('button', { name: /원문 근거 열기/ })).toBeVisible();
  await view.unmount();
  const reopened = await render(summaryWidget('settled'));
  expectA2UI('overview-artifact-health-summary', ['합성 수면 요약']);
  await reopened.unmount();
});

test('At a Glance Disease Possibility widget renders its saved result with A2UI, also after reopening', async () => {
  const texts = possibilityReportTemplate().sections.map(
    (_, index) => `합성 가능성 구간 ${index + 1}`,
  );
  const view = await render(possibilityWidget('ready'));
  expect(expectA2UI('overview-possibility-artifact', texts)).toHaveLength(
    texts.length,
  );
  await view.unmount();
  const reopened = await render(possibilityWidget('ready'));
  expectA2UI('overview-possibility-artifact', texts);
  await reopened.unmount();
});

test('a retained possibility narrative with its own headings also renders with A2UI in the widget', async () => {
  const view = await render(
    possibilityWidget('ready', {
      paragraphs: [
        '## 합성 관찰\n합성 관찰 본문\n## 합성 다음 단계\n합성 단계 본문',
      ],
      savedPossibilityNarrative: true,
    } as unknown as typeof possibility),
  );
  expectA2UI('overview-possibility-artifact', [
    '합성 관찰 본문',
    '합성 단계 본문',
  ]);
  expect(screen.getByRole('header', { name: '합성 관찰' })).toBeVisible();
  await view.unmount();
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
    expect(screen.queryByText('합성 핵심 요약')).toBeNull();
    expect(screen.queryByText('합성 수면 요약')).toBeNull();
    expect(screen.queryByText('합성 가능성 구간 1')).toBeNull();
    if (status === 'error')
      expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
    await view.unmount();
  },
);

test('a result without sections renders no surface, value or chart', async () => {
  const view = await render(
    summaryWidget('settled', {
      ...summary,
      analysis: { hypotheses: [] },
    }),
  );
  expect(screen.queryAllByTestId(reportA2UISurfaceTestID)).toHaveLength(0);
  expect(screen.queryByText(/근거 \d+개/)).toBeNull();
  await view.unmount();
});
