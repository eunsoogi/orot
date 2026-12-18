import type { EvidenceReference } from '@orot/agent-runtime';
import { useContext } from 'react';
import { View } from 'react-native';
import {
  dailyReportOverviewTakeaway,
  dailyReportPresentation,
} from '../../aiFeatures/integration/conversationDailyReportText';
import {
  DailyReportSourceLinks,
  dailyReportSourceAvailability,
} from '../../aiFeatures/integration/DailyReportSourceLinks';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { DailyReportRegeneration } from '../../aiFeatures/integration/conversationIntent';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import { ReportActionButton } from '../../layout/ReportActionButton';
import { DailySummaryEligibilityContext } from './DailySummaryEligibilityContext';
import { dailyOverviewStatusMessage } from './overviewDailyStatusMessage';
import { OverviewHealthConnectionAction } from './OverviewHealthConnectionAction';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { generatedMaterialDate } from '../../generatedReports/generatedMaterialDate';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import { useOverviewArtifactReceipt } from './overviewArtifactReceipt';
import { overviewArtifactStyles } from './overviewArtifactStyles';
import {
  overviewDailySummaryStyles as styles,
  useOverviewDailyCardStyle,
} from './overviewDailySummaryStyles';
import type { OpenDailyReportDetail } from './overviewDailyPublication';
import { useDailyReportDetailModal } from './useDailyReportDetailModal';
import { OverviewDailyReportDetail } from './OverviewDailyReportDetail';
import { TitleBadgeLine } from '../../layout/TitleBadgeLine';
import { overviewMetricStyles } from './overviewMetricStyles';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import type { RetainedRouteActionAuthority } from '../../navigation/navigationRouteContracts';
import type { OverviewWidgetBlockedState } from './overviewWidgetBlocked';
const testID = 'overview-artifact-daily-report';
const intent = 'daily-report';
export function OverviewRetainedDailyWidget({
  read,
  busy,
  disabled,
  blocked,
  onCreate,
  openDetail,
  dailyReportSources,
  hasEligibleLocalRecords,
  onOpenSource,
  canAct,
  invalidate,
  onRetry,
}: {
  read: OverviewDailyReportState;
  busy: boolean;
  disabled: boolean;
  blocked?: OverviewWidgetBlockedState;
  onCreate: (regenerate?: DailyReportRegeneration) => void;
  openDetail?: OpenDailyReportDetail;
  dailyReportSources: AiFeatureServices['dailyReportSources'];
  hasEligibleLocalRecords?: boolean;
  onOpenSource?: (source: EvidenceReference) => void;
  canAct: RetainedRouteActionAuthority;
  invalidate: () => void;
  onRetry?: () => void;
}) {
  const cardStyle = useOverviewDailyCardStyle();
  const eligibility = useContext(DailySummaryEligibilityContext);
  const headingHealthSettings = useContext(OverviewHealthConnectionAction);
  const saved = read.status === 'saved' ? read.value : undefined;
  const revision = saved
    ? JSON.stringify([saved.context.identity.key, saved.runId, saved.revision])
    : undefined;
  const {
    selected,
    showDetails,
    openDetails,
    closeDetails,
    openSource,
    didDismiss,
  } = useDailyReportDetailModal(
    revision,
    read.status === 'saved' ? read : undefined,
    canAct,
    onOpenSource,
    openDetail,
  );
  const date = generatedMaterialDate(saved?.report.generatedAt);
  const report = saved ? dailyReportPresentation(saved) : undefined;
  const takeaway =
    saved && report && dailyReportOverviewTakeaway(saved, report);
  const noRecords =
    read.status === 'empty' &&
    (hasEligibleLocalRecords ?? eligibility.hasEligibleHealthRecords) === false;
  // Keep a local recovery route unless the health heading offers this exact action.
  const openHealthSettings =
    noRecords && headingHealthSettings !== eligibility.onOpenHealthData
      ? eligibility.onOpenHealthData
      : undefined;
  useOverviewArtifactReceipt(
    intent,
    read.status === 'saved' ? 'settled' : read.status,
  );
  const hasSources = saved && dailyReportSourceAvailability(saved.report);
  const sourceLinks = (
    onOpen: ((source: EvidenceReference) => void) | undefined,
    suffix = '',
  ) =>
    saved && hasSources && onOpen && dailyReportSources ? (
      <DailyReportSourceLinks
        overview
        sourceAvailable={hasSources}
        identity={saved.context.identity}
        runId={saved.runId}
        revision={saved.revision}
        resolve={dailyReportSources}
        allowAction={canAct}
        allowPresentation={canAct.presentationCurrent}
        controlsDisabled={busy}
        onOpen={onOpen}
        onStale={invalidate}
        testIDPrefix={`overview-daily-report-source${suffix}`}
      />
    ) : undefined;
  const footer = sourceLinks(onOpenSource);
  return (
    <View style={cardStyle} testID={testID}>
      <View style={styles.heading} testID={`${testID}-header-row`}>
        <View style={styles.headingTitle} testID={`${testID}-heading`}>
          <TitleBadgeLine badge={date}>
            <AppText
              accessibilityRole="header"
              style={overviewMetricStyles.widgetTitle}
            >
              {t('overview.artifact.dailyTitle')}
            </AppText>
          </TitleBadgeLine>
        </View>
        {saved && !busy ? (
          <ReportActionButton
            label={t('dailyReport.overview.details')}
            forward
            disabled={!(canAct.presentationCurrent ?? canAct)()}
            onPress={openDetails}
            testID={`${testID}-details`}
          />
        ) : (
          <OverviewArtifactCreateAction
            capsule
            testID={`${testID}-create`}
            title={t(
              busy
                ? 'dailyReport.overview.analyzing'
                : 'dailyReport.overview.analyze',
            )}
            busy={busy}
            disabled={disabled || noRecords || read.status === 'loading'}
            blocked={noRecords ? undefined : blocked}
            onPress={() => onCreate()}
          />
        )}
      </View>
      <View
        style={[overviewArtifactStyles.body, styles.body]}
        testID={saved ? `${testID}-body` : undefined}
      >
        {!saved ? (
          <AppText accessibilityRole="header" style={styles.takeawayTitle}>
            {t('dailyReport.focus.takeaway')}
          </AppText>
        ) : null}
        {saved && report ? (
          takeaway ? (
            <ConversationReportText
              report={{
                title: report.title,
                sections: [
                  {
                    title: t('dailyReport.focus.takeaway'),
                    content: takeaway,
                  },
                ],
              }}
              showTitle={false}
              appearance="dailyOverview"
            />
          ) : null
        ) : noRecords ? (
          <AppText
            style={overviewArtifactStyles.caption}
            testID={`${testID}-status`}
          >
            {t('dailyReport.overview.noRecords')}
          </AppText>
        ) : (
          <OverviewArtifactStatus
            intent={intent}
            status={read.status === 'saved' ? 'error' : read.status}
            testID={testID}
            onRetry={onRetry}
            generationBusy={busy}
            inlineRetry
            message={dailyOverviewStatusMessage(read)}
          />
        )}
      </View>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
      {openHealthSettings ? (
        <AppButton
          title={t('dailyReport.overview.connect')}
          accessibilityRole="link"
          variant="text"
          size="compact"
          onPress={() => {
            if (canAct()) openHealthSettings();
          }}
          style={styles.healthSettingsLink}
          testID={`${testID}-connect`}
        />
      ) : null}
      <OverviewDailyReportDetail
        report={
          showDetails && report
            ? { ...report, introduction: undefined }
            : undefined
        }
        date={saved?.report.generatedAt}
        sourceTimeZone={saved?.context.identity.timeZone}
        savedSources={saved?.context.sourceSnapshot?.records}
        revision={selected}
        sources={
          showDetails
            ? sourceLinks(onOpenSource && openSource, '-detail')
            : undefined
        }
        onClose={closeDetails}
        onRegenerate={
          disabled || busy || !saved
            ? undefined
            : () => {
                closeDetails();
                onCreate(saved);
              }
        }
        onDismiss={didDismiss}
      />
    </View>
  );
}
