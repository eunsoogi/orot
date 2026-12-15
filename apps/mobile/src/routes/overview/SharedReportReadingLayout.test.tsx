import { savedHealthSummary } from '../../ragConversation/testSupport/reportA2UIFixtures';
import { act, render, screen, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { GeneratedReportDetailPresentation } from '../../generatedReports/GeneratedReportDetailPresentation';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { ConversationMessageText } from '../../ragConversation/ConversationMessageText';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewDailyReportContent } from './OverviewDailyReportDetail';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewReportDetail } from './OverviewReportNavigation';

const original = Dimensions.get('window');
beforeEach(() => jest.useFakeTimers({ now: 1000 }));
afterEach(() => {
  Dimensions.set({ window: original });
  jest.useRealTimers();
});

const reportTitle = t('dailyReport.title');
const sectionTitle = t('dailyReport.focus.takeaway');
const paragraph =
  '합성 기록의 긴 요약 문장입니다. 작은 화면에서도 여러 줄을 읽을 수 있어야 합니다.';
const report = {
  title: reportTitle,
  sections: [{ title: sectionTitle, content: paragraph }],
};
const reportColumn = {
  alignSelf: 'center',
  width: '100%',
  maxWidth: 720,
  minWidth: 0,
  paddingHorizontal: appSpacing.xl,
} as const;
const sectionStack = { gap: appSpacing.md, minWidth: 0 };
const savedDailySources = {
  savedSources: [
    {
      source: 'health_observation',
      occurrence: { startInclusive: '2035-04-01T07:00:00.000Z' },
    },
  ],
  timeZone: 'UTC',
} as const;

test.each([
  ['portrait', 320, 3.12],
  ['expanded', 1024, 1.5],
] as const)(
  '%s report shells share insets without giving History a second page gutter',
  async (_size, width, fontScale) => {
    Dimensions.set({ window: { ...original, width, fontScale } });
    const noop = jest.fn();
    await render(
      <>
        <OverviewReportDetail kind="daily-summary">
          <OverviewDailyReportContent
            report={report}
            savedSources={savedDailySources.savedSources}
            sourceTimeZone={savedDailySources.timeZone}
          />
        </OverviewReportDetail>
        <OverviewReportDetail kind="health-summary">
          <OverviewArtifactWidget
            intent="health-summary"
            onCreate={noop}
            state={{
              status: 'settled',
              artifact: {
                summary: {
                  result: {
                    reference: {
                      summaryId: 'synthetic',
                      window: {
                        fromInclusive: '2035-04-01T00:00:00Z',
                        toExclusive: '2035-04-02T00:00:00Z',
                        timeZone: 'UTC',
                      },
                    },
                    analysis: {
                      hypotheses: [],
                      savedSummary: savedHealthSummary,
                    },
                  },
                  onOpenSource: noop,
                  onLinkError: noop,
                },
              },
            }}
          />
        </OverviewReportDetail>
        <OverviewReportDetail kind="possibilities">
          <OverviewPossibilityArtifact
            artifact={{
              state: 'ready',
              detail: { paragraphs: [paragraph] },
              canCreate: true,
              create: noop,
            }}
          />
        </OverviewReportDetail>
        <GeneratedReportDetailPresentation
          row={{
            key: 'summary:synthetic',
            id: 'synthetic',
            origin: 'summary',
            kind: 'daily_report',
            createdAt: '2035-04-01T07:25:00.000Z',
            unavailable: false,
          }}
          state={{
            status: 'ready',
            detail: {
              paragraphs: [],
              dailyReport: report,
              savedDailySources,
            },
            generation: 1,
          }}
          onRetry={noop}
          isCurrent={() => true}
        />
        <ConversationMessageText
          content={`# ${reportTitle}\n\n합성 소개\n\n## ${sectionTitle}\n${paragraph}`}
          user={false}
          assistantFormat="report-capable"
          testID="history-embedded-report"
        />
      </>,
    );
    expect(
      within(screen.getByTestId('overview-analysis-possibilities')).getByRole(
        'header',
        { name: t('overview.artifact.possibilityTitle') },
      ),
    ).toBeVisible();
    for (const id of [
      'overview-analysis-daily-summary',
      'generated-material-detail',
    ]) {
      const detail = within(screen.getByTestId(id));
      expect(detail.getByTestId(id + '-title')).toHaveTextContent(
        t('overview.artifact.dailyTitle'),
      );
      expect(detail.getAllByTestId('saved-template-text-surface')).toHaveLength(
        1,
      );
      expect(detail.getByText(paragraph)).toBeVisible();
    }
    for (const id of [
      'overview-analysis-daily-summary',
      'overview-analysis-health-summary',
      'overview-analysis-possibilities',
      'generated-material-detail',
    ])
      expect(screen.getByTestId(id)).toHaveStyle(reportColumn);
    expect(screen.getByTestId('overview-analysis-health-summary')).toHaveStyle({
      gap: appSpacing.sm,
      paddingVertical: appSpacing.sm,
    });

    // Let the actual ready Possibility prose finish its 320 ms glyph fade.
    await act(() => jest.advanceTimersByTime(320));
    // The same saved revision uses the same selectable narrative and
    // source snapshot in the active scene and the read-only Records scene.
    // The source strip is outside the reading body in both.
    for (const id of [
      'overview-analysis-daily-summary',
      'generated-material-detail',
    ]) {
      const detail = within(screen.getByTestId(id));
      const body = within(detail.getByTestId('saved-template-text-surface'));
      expect(body.getByText(paragraph)).toBeVisible();
      const sourceLabel = t('dailyReport.source.health');
      expect(body.queryByText(sourceLabel)).toBeNull();
      const sources = detail.getByTestId('rag-conversation-sources');
      expect(within(sources).getByText(sourceLabel)).toBeVisible();
    }

    const summary = screen.getByTestId('overview-artifact-health-summary');
    const possibilityFrame = screen.getByTestId(
      'overview-possibility-artifact',
    );
    expect(summary).toHaveStyle(
      StyleSheet.flatten(possibilityFrame.props.style),
    );
    expect(summary).not.toHaveStyle({
      backgroundColor: appColors.overviewWidgetSurface,
    });
    expect(
      screen.getByTestId('overview-artifact-health-summary-body'),
    ).toHaveStyle(sectionStack);
    expect(screen.getByTestId('health-summary-card')).toHaveStyle(sectionStack);
    const possibility = within(
      screen.getByTestId('overview-analysis-possibilities'),
    );
    expect(
      possibility.getByTestId('saved-template-text-surface'),
    ).toBeVisible();
    expect(possibility.getByText(paragraph)).toBeVisible();
    const history = screen.getByTestId('history-embedded-report');
    expect(history).toHaveStyle(sectionStack);
    expect(history).not.toHaveStyle({
      paddingHorizontal: appSpacing.xl,
    });
    expect(within(history).getByText(paragraph)).toBeVisible();
    expect(
      screen.queryByTestId('generated-report-source-citation-0'),
    ).toBeNull();
  },
);
