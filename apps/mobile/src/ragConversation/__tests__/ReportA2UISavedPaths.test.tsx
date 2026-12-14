import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { DailyReportSavedSection } from '../../aiFeatures/integration/DailyReportSavedSection';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { projectGeneratedSummaryDetail } from '../../generatedReports/summaryDetail';
import { reference } from '../../diseaseHypotheses/taskTestSupport';
import { t } from '../../i18n';
import { OverviewRetainedDailyWidget } from '../../routes/overview/OverviewRetainedDailyWidget';
import { HealthSummaryCard } from '../HealthSummaryCard';
import type { HealthSummaryResult } from '../healthSummary';
import { daily, inside, legacyDaily } from '../testSupport/reportA2UIFixtures';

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
      screen
        .getAllByTestId('report-evidence-labels')
        .some(labels => within(labels).queryByText('근거 기록 2건') !== null),
    ).toBe(true);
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

test('an older Daily Summary with only observations shows them as A2UI with their evidence, first and reopened', async () => {
  const legacy = legacyDaily;
  for (let open = 0; open < 2; open++) {
    const view = await render(
      <DailyReportSavedSection
        saved={legacy}
        feature={{ lookup: jest.fn() } as never}
        onChat={jest.fn()}
        onStale={jest.fn()}
      />,
    );
    await fireEvent.press(screen.getByText(t('dailySynthesis.expand')));
    expect(inside('card', '합성 관측 기록')).toBe(true);
    expect(inside('row', '근거 기록 2건')).toBe(true);
    await view.unmount();
    const widget = await render(
      <OverviewRetainedDailyWidget
        read={{ status: 'saved', value: legacy }}
        busy={false}
        disabled={false}
        onCreate={jest.fn()}
        dailyReportSources={undefined}
        canAct={() => true}
        invalidate={jest.fn()}
      />,
    );
    await fireEvent.press(
      screen.getByTestId('overview-artifact-daily-report-details'),
    );
    expect(
      await screen.findByTestId('overview-daily-report-detail'),
    ).toBeVisible();
    expect(inside('row', '근거 기록 2건')).toBe(true);
    await widget.unmount();
  }
});

test('an unsaved Health Record Summary in chat never shows a success surface, first and reopened', async () => {
  const result = (
    savedSummary: HealthSummaryResult['analysis']['savedSummary'],
  ) =>
    ({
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
            summary: '합성 미저장 본문',
            uncertainty: '합성 불확실성',
            missingData: [],
            supportingEvidence: [reference],
            contraryEvidence: [],
          },
        ],
        savedSummary,
      },
    }) as HealthSummaryResult;
  for (const savedSummary of [
    { status: 'failed' as const },
    { status: 'source_unavailable' as const },
    undefined,
  ])
    for (let open = 0; open < 2; open++) {
      const view = await render(
        <HealthSummaryCard
          result={result(savedSummary)}
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
          onRetry={jest.fn()}
        />,
      );
      expect(screen.getByText('합성 미저장 본문')).toBeVisible();
      expect(screen.queryAllByTestId('report-a2ui-surface')).toHaveLength(0);
      expect(screen.queryAllByTestId('conversation-a2ui-card')).toHaveLength(0);
      await view.unmount();
    }
  const saved = await render(
    <HealthSummaryCard
      result={result({
        status: 'saved',
        id: 'synthetic-saved',
        createdAt: '2026-10-08T00:00:00Z',
        modelName: 'synthetic',
      })}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  expect(inside('card', '합성 미저장 본문')).toBe(true);
  await saved.unmount();
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
