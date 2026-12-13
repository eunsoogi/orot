import { savedHealthSummary } from '../../ragConversation/testSupport/reportA2UIFixtures';
import { render, screen, within } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { GeneratedReportDetailPresentation } from '../../generatedReports/GeneratedReportDetailPresentation';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { ConversationMessageText } from '../../ragConversation/ConversationMessageText';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewDailyReportContent } from './OverviewDailyReportDetail';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewReportDetail } from './OverviewReportNavigation';

const original = Dimensions.get('window');
afterEach(() => Dimensions.set({ window: original }));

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
          <OverviewDailyReportContent report={report} />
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
              savedDailySources: {},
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
        { name: t('conversationTemplate.possibilities.title') },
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

    expect(
      within(
        screen.getByTestId('overview-analysis-health-summary'),
      ).getByTestId('overview-artifact-health-summary'),
    ).toHaveStyle({
      paddingHorizontal: appSpacing.none,
      padding: appSpacing.lg,
      // Keep the intentional analysis surface and its rounded geometry.
      backgroundColor: appColors.overviewWidgetSurface,
      borderRadius: appRadii.card,
      borderWidth: 0,
    });
    expect(
      screen.getByTestId('overview-artifact-health-summary-body'),
    ).toHaveStyle(sectionStack);
    expect(screen.getByTestId('health-summary-card')).toHaveStyle(sectionStack);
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
