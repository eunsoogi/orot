import { render, screen, within } from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { DailyReportSavedSection } from '../../aiFeatures/integration/DailyReportSavedSection';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import type { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { projectGeneratedSummaryDetail } from '../../generatedReports/summaryDetail';
import { reference } from '../../diseaseHypotheses/taskTestSupport';
import { t } from '../../i18n';

type Saved = Extract<
  Awaited<ReturnType<ReturnType<typeof createDailyReportFeature>['lookup']>>,
  { status: 'saved' }
>;
const ref = (recordId: string) => ({ source: 'health_observation', recordId });
/** Synthetic saved Daily Summary with #3133 roles and two distinct sources. */
const daily = {
  status: 'saved',
  runId: 'synthetic-run',
  revision: 1,
  context: {
    identity: createDailyReportIdentity('2035-01-01', 'UTC'),
    generationCutoff: '2035-01-01T12:00:00Z',
  },
  report: {
    generatedAt: '2035-01-01T12:01:00Z',
    focusedPresentation: true,
    observations: [],
    supportedContext: [
      {
        text: '합성 핵심 판단',
        sourceReferences: [ref('a'), ref('b')],
        focus: 'takeaway',
      },
      { text: '합성 평소와 비슷한 점', sourceReferences: [], focus: 'similar' },
      { text: '합성 판단 한계', sourceReferences: [], focus: 'gap' },
      { text: '합성 내일 할 일', sourceReferences: [], focus: 'follow_up' },
    ],
    followUpQuestions: [],
    coverage: [],
  },
} as unknown as Saved;

const inside = (kind: string, text: string | RegExp) =>
  screen
    .queryAllByTestId(`conversation-a2ui-${kind}`)
    .some(node => within(node).queryByText(text) !== null);

test('the dedicated Daily Summary screen shows its evidence row, similar and gap roles, first and reopened', async () => {
  for (let open = 0; open < 2; open++) {
    const view = await render(
      <DailyReportSavedSection
        saved={daily}
        feature={{ lookup: jest.fn() } as never}
        onChat={jest.fn()}
        onStale={jest.fn()}
      />,
    );
    expect(inside('card', '합성 핵심 판단')).toBe(true);
    expect(inside('row', '근거 기록 2건')).toBe(true);
    expect(
      screen.getByRole('header', { name: t('dailyReport.focus.similar') }),
    ).toBeVisible();
    expect(inside('column', '합성 평소와 비슷한 점')).toBe(true);
    expect(inside('list', '합성 판단 한계')).toBe(true);
    await view.unmount();
  }
});

test('a saved Daily Summary body stays selectable text with its existing ID, first and reopened', async () => {
  const detail = {
    paragraphs: [],
    dailyReport: dailyReportPresentation(daily),
  };
  for (let open = 0; open < 2; open++) {
    const view = await render(
      <GeneratedReportContent detail={detail} savedReader />,
    );
    const body = screen.getByTestId('generated-report-paragraph-0');
    expect(body).toHaveTextContent('합성 핵심 판단');
    expect(body.props.selectable).toBe(true);
    expect(inside('card', '합성 핵심 판단')).toBe(true);
    expect(inside('row', '근거 기록 2건')).toBe(true);
    expect(inside('list', '합성 판단 한계')).toBe(true);
    await view.unmount();
  }
});

test('a saved structured Disease Possibility analysis opens in Records as A2UI, first and reopened', async () => {
  const detail = projectGeneratedSummaryDetail({
    hypotheses: [
      {
        title: '합성 심박 기록',
        summary: '합성 구조형 가능성 본문',
        uncertainty: '합성 가능성 불확실성',
        missingData: ['합성 가능성 부족 자료'],
        supportingEvidence: [reference],
        contraryEvidence: [],
      },
    ],
  });
  for (let open = 0; open < 2; open++) {
    const view = await render(
      <GeneratedReportContent detail={detail} savedReader />,
    );
    expect(inside('card', '합성 구조형 가능성 본문')).toBe(true);
    expect(inside('row', /뒷받침 근거 1개 · 반대 근거 0개/)).toBe(true);
    expect(inside('list', '합성 가능성 불확실성')).toBe(true);
    expect(inside('list', '합성 가능성 부족 자료')).toBe(true);
    await view.unmount();
  }
});
