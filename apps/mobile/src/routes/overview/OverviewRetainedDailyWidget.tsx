import type { EvidenceReference } from '@orot/agent-runtime';
import { useContext, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import { DailyReportSourceLinks } from '../../aiFeatures/integration/DailyReportSourceLinks';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { ReportActionButton } from '../../layout/ReportActionButton';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { ConversationReportText } from '../../ragConversation/ConversationReportText';
import { DailySummaryEligibilityContext } from './DailySummaryEligibilityContext';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { overviewReportDateBadge } from './OverviewArtifactHeading';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import { useOverviewArtifactReceipt } from './overviewArtifactReceipt';
import { overviewArtifactStyles } from './overviewArtifactStyles';
import { OverviewDailyReportDetail } from './OverviewDailyReportDetail';
import { OverviewReportInGridCard } from './OverviewReportGridCard';
import { OverviewWidgetHeading } from './OverviewWidgetHeading';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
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
  onOpenSource?: (source: EvidenceReference) => void;
  canAct: () => boolean;
  invalidate: () => void;
  onRetry?: () => void;
}) {
  const contained = useContext(OverviewReportInGridCard);
  const eligibility = useContext(DailySummaryEligibilityContext);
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
    read.status === 'empty' && eligibility.hasEligibleHealthRecords === false;
  const canConnect =
    read.status === 'empty' &&
    eligibility.hasEligibleHealthRecords !== true &&
    eligibility.onOpenHealthData;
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
        identity={saved.context.identity}
        runId={saved.runId}
        revision={saved.revision}
        resolve={dailyReportSources}
        allowAction={canAct}
        controlsDisabled={busy}
        onOpen={onOpen}
        onStale={invalidate}
        testIDPrefix={`overview-daily-report-source${suffix}`}
      />
    ) : undefined;

  return (
    <View
      style={[
        contained
          ? overviewArtifactStyles.contained
          : overviewArtifactStyles.widget,
        styles.card,
      ]}
      testID={testID}
    >
      <OverviewWidgetHeading
        heading
        title={t('overview.artifact.dailyTitle')}
        badge={date}
        testID={`${testID}-heading`}
      />
      <View
        style={[overviewArtifactStyles.body, styles.body]}
        testID={saved ? `${testID}-body` : undefined}
      >
        {saved && report ? (
          <>
            {key ? (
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
              />
            ) : null}
            {sourceLinks(onOpenSource)}
          </>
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
          />
        )}
      </View>
      <View style={styles.actions}>
        {saved ? (
          <ReportActionButton
            label={t('dailyReport.overview.details')}
            disabled={busy}
            onPress={() => {
              if (canAct()) setSelected(revision);
            }}
            testID={`${testID}-details`}
          />
        ) : null}
        <OverviewArtifactCreateAction
          capsule
          testID={`${testID}-create`}
          title={t(
            busy
              ? 'dailyReport.overview.analyzing'
              : saved
                ? 'dailyReport.overview.regenerate'
                : 'dailyReport.overview.analyze',
          )}
          busy={busy}
          disabled={disabled || noRecords || read.status === 'loading'}
          blocked={noRecords ? undefined : blocked}
          onPress={onCreate}
        />
        {canConnect ? (
          <ReportActionButton
            label={t('dailyReport.overview.connect')}
            onPress={canConnect}
            testID={`${testID}-connect`}
          />
        ) : null}
      </View>
      <OverviewDailyReportDetail
        report={
          showDetails && report
            ? { ...report, introduction: undefined }
            : undefined
        }
        date={date}
        revision={selected}
        sources={
          showDetails && onOpenSource
            ? sourceLinks(openSource, '-detail')
            : undefined
        }
        onClose={closeDetails}
        onDismiss={didDismiss}
      />
    </View>
  );
}

// Reserve three readable lines' worth of body without imposing a maximum.
const dailySummaryBodyMinHeight = 76;

const styles = StyleSheet.create({
  card: { padding: appSpacing.lg, backgroundColor: appColors.primarySoft },
  body: { minHeight: dailySummaryBodyMinHeight },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.xs },
});
