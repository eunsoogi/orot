import type { EvidenceReference } from '@orot/agent-runtime';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import { DailyReportSourceLinks } from '../../aiFeatures/integration/DailyReportSourceLinks';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

import { View } from 'react-native';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';

export function OverviewRetainedDailyWidget({
  read,
  busy,
  disabled,
  onCreate,
  dailyReportSources,
  onOpenSource,
  canAct,
  protectedSnapshot,
  invalidate,
}: {
  read: OverviewDailyReportState;
  busy: boolean;
  disabled: boolean;
  onCreate: () => void;
  dailyReportSources: AiFeatureServices['dailyReportSources'];
  onOpenSource?: (source: EvidenceReference) => void;
  canAct: () => boolean;
  protectedSnapshot: boolean;
  invalidate: () => void;
}) {
  const widget = (
    <OverviewArtifactWidget
      intent="daily-report"
      onCreate={onCreate}
      disabled={disabled}
      actionBusy={busy}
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
  // A localized native cover cannot reveal its old surface without an exact
  // generation acknowledgment. Retire it with its admitted snapshot instead;
  // a new positive read mounts a new surface, never unveils the old one.
  if (!hasAppointmentPreparationSnapshotSurface || !protectedSnapshot)
    return widget;
  // Settled paint has no action or accessibility authority under the cover.
  const interactive = canAct();
  return (
    <AppointmentPreparationSnapshotSurface
      testID="overview-daily-snapshot-surface"
      pointerEvents={interactive ? 'auto' : 'none'}
      retireOnWindowRebind
      parkOnSameWindowDetach
      onLocalized={invalidate}
      onDetached={invalidate}
    >
      <View
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      >
        {widget}
      </View>
    </AppointmentPreparationSnapshotSurface>
  );
}
