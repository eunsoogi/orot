import { useEffect, useLayoutEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { confirmNavigationLeave } from '../../navigation/navigationLeaveConfirmation';
import type { NavigationLeaveState } from '../../navigation/navigationLeaveGuard';
import type { NavigationRouteActions } from '../../navigation/NavigationRouteAdapter';
import type { AiFeatureRouteName } from './aiFeatureNavigation';

export type AiFeatureNavigationStateChange = (
  routeKey: string,
  state: NavigationLeaveState | null,
) => void;

export type AiFeatureScreenLeaveState = Omit<
  NavigationLeaveState,
  'revision' | 'inputRevision'
>;

/** Publishes committed screen state before the shared back guard can read it. */
export function useAiFeatureScreenNavigationState(
  routeKey: string | undefined,
  state: AiFeatureScreenLeaveState,
  inputRevision: number,
  onChange?: AiFeatureNavigationStateChange,
) {
  const revision = useRef(0);
  const {
    hasOngoingOperation,
    hasUnsavedChanges,
    isRecording,
    ongoingOperationKind,
  } = state;

  useLayoutEffect(() => {
    if (!routeKey || !onChange) return;
    revision.current += 1;
    onChange(routeKey, {
      hasUnsavedChanges,
      isRecording,
      hasOngoingOperation,
      ongoingOperationKind,
      revision: revision.current,
      inputRevision,
    });
  }, [
    hasOngoingOperation,
    hasUnsavedChanges,
    inputRevision,
    isRecording,
    onChange,
    ongoingOperationKind,
    routeKey,
  ]);

  useEffect(() => {
    if (!routeKey || !onChange) return;
    return () => onChange(routeKey, null);
  }, [onChange, routeKey]);
}

/** Requires each stateful feature route to publish its own leave state. */
export function useAiFeatureRouteLeaveState(
  navigation: NavigationRouteActions<AiFeatureRouteName>,
  statesByRouteKey: MutableRefObject<Map<string, NavigationLeaveState>>,
) {
  const route = navigation.route;
  useLayoutEffect(() => {
    if (!isStatefulFeatureRoute(route.name)) return;
    const routeKey = route.key;
    return navigation.registerLeaveState({
      readState: () => {
        const state = statesByRouteKey.current.get(routeKey);
        if (!state)
          throw new Error('The active AI screen has not reported state.');
        return state;
      },
      confirm: confirmNavigationLeave,
    });
  }, [navigation, route.key, route.name, statesByRouteKey]);
}

/** Read-only history and saved results have no pending edits to guard. */
export function useAiFeatureStatelessRouteLeaveState(
  navigation: NavigationRouteActions<AiFeatureRouteName>,
) {
  const route = navigation.route;
  useLayoutEffect(() => {
    if (
      route.name !== 'conversation-history' &&
      route.name !== 'summary-history' &&
      route.name !== 'saved-visit-questions'
    )
      return;
    return navigation.registerLeaveState({
      readState: () => ({
        hasUnsavedChanges: false,
        isRecording: false,
        hasOngoingOperation: false,
        revision: 0,
        inputRevision: 0,
      }),
    });
  }, [navigation, route.key, route.name]);
}

function isStatefulFeatureRoute(
  route: AiFeatureRouteName,
): route is
  | 'overview-daily-summary'
  | 'overview-health-summary'
  | 'overview-disease-possibilities'
  | 'saved-analysis'
  | 'daily-report'
  | 'entry'
  | 'health-summary'
  | 'visit-questions'
  | 'disease-hypotheses'
  | 'conversation-follow-up'
  | 'external-evidence'
  | 'source-detail' {
  return (
    route === 'overview-daily-summary' ||
    route === 'overview-health-summary' ||
    route === 'overview-disease-possibilities' ||
    route === 'entry' ||
    route === 'daily-report' ||
    route === 'health-summary' ||
    route === 'visit-questions' ||
    route === 'saved-analysis' ||
    route === 'disease-hypotheses' ||
    route === 'conversation-follow-up' ||
    route === 'external-evidence' ||
    route === 'source-detail'
  );
}
