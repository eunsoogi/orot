import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import { useCommittedHealthPatternRecommendations } from '../../aiFeatures/integration/useCommittedHealthPatternRecommendations';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';

type SuggestionServices = Pick<
  AiFeatureServices,
  'readCommittedHealthPatternSummary' | 'recommendHealthPatterns'
>;
type RouteSubscription = (listener: () => void) => () => void;

function routeAdmission(
  actionsCurrent: () => boolean,
  subscribe: RouteSubscription,
) {
  let snapshot = { active: actionsCurrent() === true };
  function getSnapshot() {
    const active = actionsCurrent() === true;
    if (snapshot.active !== active) snapshot = { active };
    return snapshot;
  }
  return {
    getSnapshot,
    subscribe(listener: () => void) {
      return subscribe(() => {
        // Retire the old admitted lifetime even when cover→reveal is batched.
        getSnapshot();
        listener();
      });
    },
  };
}

/** Binds preparation to the actual unified analysis route's live action
 * ownership. Retained presentation alone never starts or prolongs a read. */
export function useOverviewOwnedPatternSuggestions({
  services,
  window,
  actionsCurrent,
  retainOnInactive = false,
  subscribe,
  onSettled,
}: {
  readonly services: SuggestionServices;
  readonly window?: HealthContextWindow;
  readonly actionsCurrent: () => boolean;
  readonly retainOnInactive?: boolean;
  readonly subscribe: RouteSubscription;
  readonly onSettled?: () => void;
}) {
  const admission = useMemo(
    () => routeAdmission(actionsCurrent, subscribe),
    [actionsCurrent, subscribe],
  );
  const owner = useSyncExternalStore(
    admission.subscribe,
    admission.getSnapshot,
    admission.getSnapshot,
  );
  const current = useCallback(
    () => owner.active && admission.getSnapshot() === owner,
    [admission, owner],
  );
  return useCommittedHealthPatternRecommendations({
    window: owner.active || retainOnInactive ? window : undefined,
    retainOnInactive,
    isCurrent: current,
    readCommitted: services.readCommittedHealthPatternSummary,
    recommend: services.recommendHealthPatterns,
    onSettled,
  });
}
