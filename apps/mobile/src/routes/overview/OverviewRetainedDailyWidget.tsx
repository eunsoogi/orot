import type { EvidenceReference } from '@orot/agent-runtime';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import { DailyReportSourceLinks } from '../../aiFeatures/integration/DailyReportSourceLinks';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import type { OverviewWidgetBlockedState } from './overviewWidgetBlocked';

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
  return (
    <OverviewArtifactWidget
      intent="daily-report"
      onCreate={onCreate}
      disabled={disabled}
      blocked={blocked}
      actionBusy={busy}
      onRetry={onRetry}
      state={
        read.status === 'saved'
          ? {
              status: 'settled',
              artifact: {
                report: {
                  ...dailyReportPresentation(read.value),
                  introduction: undefined,
                },
                reportDate: read.value.context.identity.localDate,
                sources:
                  onOpenSource && dailyReportSources ? (
                    <DailyReportSourceLinks
                      transcript
                      identity={read.value.context.identity}
                      runId={read.value.runId}
                      revision={read.value.revision}
                      resolve={dailyReportSources}
                      allowAction={canAct}
                      controlsDisabled={busy}
                      onOpen={onOpenSource}
                      onStale={invalidate}
                      testIDPrefix="overview-daily-report-source"
                    />
                  ) : undefined,
              },
            }
          : { status: read.status }
      }
    />
  );
}
