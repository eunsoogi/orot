import { useReportDetailProgress } from './useOverviewWidgetActionProgress';
import { useCallback } from 'react';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { useAppRuntimeActive } from '../../appEntry/AppRuntimeActivation';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { useRetainedRouteOwner } from '../../navigation/useRetainedRouteOwner';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import type { OverviewSourceNavigation } from './overviewSourceNavigation';
import { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import { OverviewReportDetail } from './OverviewReportNavigation';
import { useStartupOverviewReportViews } from './StartupOverviewReportViews';
import { useOverviewReportHandoff } from './useOverviewReportHandoff';

/** Native route owns navigation and action authority; shared report stores still own its data.
 * Only Disease Possibility uses this route: Health Record Summary was removed. */
export function OverviewReportNativeRoute({
  ownership,
  isCurrent,
  services,
  onOpenSource,
}: {
  readonly ownership: NavigationRouteOwnership;
  readonly isCurrent?: () => boolean;
  readonly services: AiFeatureServices;
  readonly onOpenSource: OverviewSourceNavigation['onOpenSource'];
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
  useReportDetailProgress(
    store,
    'possibilities',
    route.active && runtimeActive,
  );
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
    (keepStaged() ? startup.possibility : undefined) ?? reports.possibility;
  return (
    <OverviewReportDetail kind="possibilities">{body}</OverviewReportDetail>
  );
}
