import type { EvidenceReference } from '@orot/agent-runtime';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import { DailyReportSourceLinks } from '../../aiFeatures/integration/DailyReportSourceLinks';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { hasOverviewProtectedSnapshot } from './OverviewProtectedSnapshot';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

export function OverviewRetainedDailyWidget({
  read,
  covered,
  busy,
  disabled,
  onCreate,
  dailyReportSources,
  onOpenSource,
  canAct,
  invalidate,
}: {
  read: OverviewDailyReportState;
  covered: boolean;
  busy: boolean;
  disabled: boolean;
  onCreate: () => void;
  dailyReportSources: AiFeatureServices['dailyReportSources'];
  onOpenSource?: (source: EvidenceReference) => void;
  canAct: () => boolean;
  invalidate: () => void;
}) {
  const retained = hasOverviewProtectedSnapshot && read.status === 'saved';
  return (
    <OverviewArtifactWidget
      intent="daily-report"
      onCreate={onCreate}
      disabled={disabled}
      actionBusy={busy}
      snapshot={
        retained
          ? {
              certified: !covered,
              interactive: canAct(),
              onCovered: invalidate,
            }
          : undefined
      }
      state={
        covered && !retained
          ? { status: 'covered' }
          : read.status === 'saved'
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
