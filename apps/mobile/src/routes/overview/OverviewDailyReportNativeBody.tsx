import { OverviewReportRemoval } from './OverviewReportRemoval';
import type { AiFeatureFlowScreenProps } from '../../aiFeatures/integration/AiFeatureFlowScreenTypes';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import {
  DailyReportSourceLinks,
  dailyReportSourceAvailability,
} from '../../aiFeatures/integration/DailyReportSourceLinks';
import { dailyReportOverviewDisplay } from '../../aiFeatures/integration/dailyReportDisplayCopy';
import {
  OverviewDailyReportContent,
  useDailyReportDetailSubtitle,
} from './OverviewDailyReportDetail';
import { OverviewReportDetail } from './OverviewReportNavigation';
import {
  useNativeDailyReportRegeneration,
  type NativeDailyReportProps,
} from './useNativeDailyReportRegeneration';

export function OverviewDailyReportNativeBody(props: NativeDailyReportProps) {
  const { lease, onOpenSource, services } = props;
  const {
    busy,
    saved,
    canAct,
    confirmAction,
    currentAction,
    onRegenerate,
    refused,
  } = useNativeDailyReportRegeneration(props);
  const { report } = dailyReportOverviewDisplay(saved ?? undefined);
  const subtitle = useDailyReportDetailSubtitle(saved?.report.generatedAt);
  const sourceLinks = saved ? (
    <DailyReportSourceLinks
      sourceAvailable={dailyReportSourceAvailability(saved.report)}
      identity={saved.context.identity}
      runId={saved.runId}
      revision={saved.revision}
      resolve={services.dailyReportSources}
      allowAction={canAct}
      confirmAction={confirmAction}
      allowPresentation={currentAction}
      controlsDisabled={busy}
      onOpen={source =>
        canAct() && lease.openCitation(() => onOpenSource(source))
      }
      onStale={lease.retire}
      testIDPrefix="overview-daily-report-source-detail"
      overview
    />
  ) : undefined;
  return (
    <OverviewReportDetail
      kind="daily-summary"
      subtitle={saved ? subtitle : undefined}
      interactive={currentAction()}
    >
      {saved && report ? (
        <>
          <OverviewReportRemoval
            body={saved.report}
            current={canAct}
            presented={currentAction}
          />
          <OverviewDailyReportContent
            report={report}
            savedSources={saved.context.sourceSnapshot?.records}
            sourceTimeZone={saved.context.identity.timeZone}
            sources={sourceLinks}
            refused={refused}
            onRegenerate={onRegenerate}
          />
        </>
      ) : null}
    </OverviewReportDetail>
  );
}

export function DailyReportRoute({
  dailyDetail,
  pushDailySource,
  isEntryCurrent,
  services,
}: AiFeatureFlowScreenProps) {
  const store = useConversationSessions();
  return dailyDetail && pushDailySource && isEntryCurrent ? (
    <OverviewDailyReportNativeBody
      {...dailyDetail}
      sharedPublication={dailyDetail.publication}
      store={store}
      isCurrent={isEntryCurrent}
      onOpenSource={pushDailySource}
      services={services}
    />
  ) : null;
}
