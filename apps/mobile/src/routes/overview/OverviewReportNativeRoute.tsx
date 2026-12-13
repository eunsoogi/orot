import { useReportDetailProgress } from './useOverviewWidgetActionProgress';
import { useCallback } from 'react';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { useAppRuntimeActive } from '../../appEntry/AppRuntimeActivation';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { useRetainedRouteOwner } from '../../navigation/useRetainedRouteOwner';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import type { SummarySourceNavigation } from './OverviewHealthSummaryResult';
import { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import {
  OverviewReportDetail,
  type OverviewReportKind,
} from './OverviewReportNavigation';
import { useStartupOverviewReportViews } from './StartupOverviewReportViews';
import { useOverviewReportHandoff } from './useOverviewReportHandoff';

/** Native route owns navigation and action authority; shared report stores still own its data. */
export function OverviewReportNativeRoute({
  kind,
  ownership,
  isCurrent,
  services,
  onOpenSource,
}: {
  readonly kind: OverviewReportKind;
  readonly ownership: NavigationRouteOwnership;
  readonly isCurrent?: () => boolean;
  readonly services: AiFeatureServices;
  readonly onOpenSource: SummarySourceNavigation['onOpenSource'];
}) {
  const store = useConversationSessions();
  const retained = useCallback(
    () => ownership.isRetained?.() ?? ownership.isCurrent(),
    [ownership],
  );
  const { dataCurrent, ...route } = useRetainedRouteOwner(
    ownership,
    isCurrent,
    retained,
  );
  const runtimeActive = useAppRuntimeActive();
  useReportDetailProgress(store, kind, route.active && runtimeActive);
  const startup = useStartupOverviewReportViews();
  const reports = useOverviewOwnedHealthWidgets({
    ...route,
    active: route.active && runtimeActive,
    isCurrent: dataCurrent,
    store,
    services,
    onOpenSource,
  });
  const keepStaged = useOverviewReportHandoff(
    startup,
    reports,
    route.active,
    runtimeActive,
  );
  const body =
    kind === 'health-summary'
      ? ((keepStaged('summary') ? startup.summary : undefined) ??
        reports.summary)
      : ((keepStaged('possibility') ? startup.possibility : undefined) ??
        reports.possibility);
  return <OverviewReportDetail kind={kind}>{body}</OverviewReportDetail>;
}
