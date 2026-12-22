import { useCallback, useLayoutEffect, useRef } from 'react';
import { AppButton } from '../../layout/AppButton';
import { t } from '../../i18n';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import { OverviewReportNativeRoute } from './OverviewReportNativeRoute';
import type { OverviewReportKind } from './OverviewReportNavigation';
import type { OverviewSourceNavigation } from './overviewSourceNavigation';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { useAppRuntimeActive } from '../../appEntry/AppRuntimeActivation';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { useRetainedRouteOwner } from '../../navigation/useRetainedRouteOwner';
import { OverviewHealthPatternContent } from './OverviewHealthPatternContent';
import type { HealthPatternRouteCapability } from './healthPatternScreenTypes';
import { useOverviewHealthPatternRouteOwner } from './useOverviewHealthPatternRouteOwner';

type RouteProps = {
  readonly kind: OverviewReportKind;
  readonly ownership: NavigationRouteOwnership;
  readonly isCurrent?: () => boolean;
  readonly services: AiFeatureServices;
  readonly onOpenSource: OverviewSourceNavigation['onOpenSource'];
};

/** The `health-summary` analysis route opens Health Pattern Finder. Health
 * Record Summary was removed, so without that capability the route shows
 * nothing rather than a summary. Saved summaries open from Records. */
export function OverviewOwnedAnalysisRoute(props: RouteProps) {
  const { kind, services } = props;
  const capability = services.healthPatternRoute;
  if (kind === 'possibilities') return <OverviewReportNativeRoute {...props} />;
  return capability ? (
    <OverviewHealthPatternRoute {...props} capability={capability} />
  ) : null;
}

/** Uses the existing unified analysis route and keeps covered presentation separate from action authority. */
function OverviewHealthPatternRoute({
  capability,
  ownership,
  isCurrent,
  services,
}: Pick<RouteProps, 'ownership' | 'isCurrent' | 'services'> & {
  readonly capability: HealthPatternRouteCapability;
}) {
  const retained = useCallback(
    () => ownership.isRetained?.() ?? ownership.isCurrent(),
    [ownership],
  );
  const { dataCurrent, actionsCurrent } = useRetainedRouteOwner(
    ownership,
    isCurrent,
    retained,
  );
  const runtimeActive = useAppRuntimeActive();
  const runtimeAdmission = useRef(false);
  const foregroundAdmission = useRef(AppState.currentState === 'active');
  const listeners = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    runtimeAdmission.current = runtimeActive;
    for (const listener of listeners.current) listener();
    return () => {
      runtimeAdmission.current = false;
    };
  }, [runtimeActive]);
  useLayoutEffect(() => {
    const applyPhase = (phase: typeof AppState.currentState) => {
      foregroundAdmission.current = phase === 'active';
      for (const listener of listeners.current) listener();
    };
    const subscription = subscribeToAppStateChanges(applyPhase);
    applyPhase(AppState.currentState);
    return () => subscription.remove();
  }, []);
  const canAct = useCallback(
    () =>
      runtimeAdmission.current &&
      foregroundAdmission.current &&
      actionsCurrent(),
    [actionsCurrent],
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      listeners.current.add(listener);
      const dispose = ownership.subscribe(listener);
      return () => {
        listeners.current.delete(listener);
        dispose();
      };
    },
    [ownership],
  );
  const { owner, weeks, setWeeks, phase, requestOtherQuestions } =
    useOverviewHealthPatternRouteOwner({
      services,
      capability,
      ownsRoute: dataCurrent,
      canAct,
      subscribe,
    });
  return (
    <OverviewHealthPatternContent
      owner={owner}
      preparationPhase={phase}
      recommendationAction={
        requestOtherQuestions ? (
          <AppButton
            title={t('healthPatterns.otherQuestions')}
            variant="text"
            onPress={requestOtherQuestions}
            testID="health-pattern-other-questions"
          />
        ) : undefined
      }
      weeks={weeks}
      onWeekChange={setWeeks}
    />
  );
}
