import { observeNavigationTest } from './navigationTestObservation';
import type { NavigationLeaveState } from './navigationLeaveGuard';
import { settleNavigationRequest } from './nativeNavigationActions';

export function resetBackAfterEscape(
  requestBack: () => Promise<boolean>,
  isCurrent: () => boolean,
  leaveDisabled: boolean,
) {
  if (isCurrent() && !leaveDisabled) settleNavigationRequest(requestBack());
}

/** A route-owned in-place detail must dismiss first without popping its UIKit stack. */
export function canNativeCompactRouteGoBack(
  routeKey: string,
  snapshot: { isTransitioning: boolean; currentRoute: { key: string } },
  ownsRouteBack: boolean,
  getLeaveStateSource: (
    routeKey: string,
  ) => { readState: () => NavigationLeaveState } | undefined,
) {
  if (ownsRouteBack && routeKey === snapshot.currentRoute.key) return false;
  if (snapshot.isTransitioning) {
    observeNavigationTest('native-guard-transitioning', { routeKey });
    return false;
  }
  try {
    const state = getLeaveStateSource(routeKey)?.readState();
    observeNavigationTest('native-guard-state', {
      routeKey,
      hasState: !!state,
      canLeave: state?.canLeave !== false,
      dirty: !!state?.hasUnsavedChanges,
      recording: !!state?.isRecording,
      ongoing: !!state?.hasOngoingOperation,
    });
    return (
      !!state &&
      state.canLeave !== false &&
      !state.hasUnsavedChanges &&
      !state.isRecording &&
      !state.hasOngoingOperation
    );
  } catch {
    observeNavigationTest('native-guard-read-failed', { routeKey });
    return false;
  }
}
