import type { EvidenceReference } from '@orot/agent-runtime';
import { useContext, useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import { DailyReportSourceLinks } from '../../aiFeatures/integration/DailyReportSourceLinks';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import { ReportActionButton } from '../../layout/ReportActionButton';
import { DailySummaryEligibilityContext } from './DailySummaryEligibilityContext';
import { dailyOverviewStatusMessage } from './overviewDailyStatusMessage';
import { OverviewHealthConnectionAction } from './OverviewHealthConnectionAction';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { overviewReportDateBadge } from './OverviewArtifactHeading';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import { useOverviewArtifactReceipt } from './overviewArtifactReceipt';
import { overviewArtifactStyles } from './overviewArtifactStyles';
import {
  overviewDailySummaryStyles as styles,
  useOverviewDailyCardStyle,
} from './overviewDailySummaryStyles';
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
  onCreate: () => void;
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
  const hasEligibleHealthRecords =
    hasEligibleLocalRecords ?? eligibility.hasEligibleHealthRecords;
  const [selected, setSelected] = useState<string>();
  const pendingSource = useRef<
    { source: EvidenceReference; revision: string } | undefined
  >(undefined);
  const saved = read.status === 'saved' ? read.value : undefined;
  const revision = saved
    ? JSON.stringify([saved.context.identity.key, saved.runId, saved.revision])
    : undefined;
  const showDetails = selected !== undefined && selected === revision;
  useEffect(() => {
    if (selected !== undefined && selected !== revision) setSelected(undefined);
  }, [revision, selected]);
  const date = overviewReportDateBadge(saved?.context.identity.localDate);
  const report = saved ? dailyReportPresentation(saved) : undefined;
  const key =
    report?.sections.find(
      section => section.title === t('dailyReport.focus.takeaway'),
    ) ?? report?.sections[0];
  const noRecords =
    read.status === 'empty' && hasEligibleHealthRecords === false;
  // Keep a local recovery route unless the health heading offers this exact action.
  const openHealthSettings =
    noRecords && headingHealthSettings !== eligibility.onOpenHealthData
      ? eligibility.onOpenHealthData
      : undefined;
  useOverviewArtifactReceipt(
    intent,
    read.status === 'saved' ? 'settled' : read.status,
  );
  const closeDetails = () => setSelected(undefined);
  const openSource = (source: EvidenceReference) => {
    if (revision && canAct()) {
      if (Platform.OS === 'ios') pendingSource.current = { source, revision };
      closeDetails();
      if (Platform.OS !== 'ios') onOpenSource?.(source);
    }
  };
  const didDismiss = () => {
    const pending = pendingSource.current;
    pendingSource.current = undefined;
    if (pending && pending.revision === revision && canAct())
      onOpenSource?.(pending.source);
  };
  const sourceLinks = (
    onOpen: ((source: EvidenceReference) => void) | undefined,
    suffix = '',
  ) =>
    saved && onOpen && dailyReportSources ? (
      <DailyReportSourceLinks
        transcript
        overview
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
            onPress={() => {
              if (canAct()) setSelected(revision);
            }}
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
            onPress={onCreate}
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
          key ? (
            <ConversationReportText
              report={{
                title: report.title,
                sections: [
                  {
                    title: t('dailyReport.focus.takeaway'),
                    content: key.content,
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
            hideSpinner={busy}
            inlineRetry
            message={dailyOverviewStatusMessage(read, busy)}
          />
        )}
      </View>
      {saved ? (
        <View style={styles.footer}>{sourceLinks(onOpenSource)}</View>
      ) : null}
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
        date={saved?.context.identity.localDate}
        sourceTimeZone={saved?.context.identity.timeZone}
        savedSources={saved?.context.sourceSnapshot?.records}
        revision={selected}
        sources={
          showDetails && onOpenSource
            ? sourceLinks(openSource, '-detail')
            : undefined
        }
        onClose={closeDetails}
        onRegenerate={
          disabled || busy
            ? undefined
            : () => {
                closeDetails();
                onCreate();
              }
        }
        onDismiss={didDismiss}
      />
    </View>
  );
}
