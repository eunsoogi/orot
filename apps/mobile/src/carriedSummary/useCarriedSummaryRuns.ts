import { useEffect } from 'react';
import { AppState } from 'react-native';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { openCarriedSummaryRuns } from './carriedSummaryRuns';

/** Requests start only in front. A report saved in the background sends its
 * request on return. This changes nothing that is shown. */
export function useCarriedSummaryRuns(
  consent: ExecutionConsentPort,
  enabled: boolean,
) {
  useEffect(() => {
    if (!enabled) return;
    let close: (() => void) | undefined;
    const follow = (inFront: boolean) => {
      if (inFront) close ??= openCarriedSummaryRuns({ consent });
      else {
        close?.();
        close = undefined;
      }
    };
    follow(AppState.currentState === 'active');
    const subscription = subscribeToAppStateChanges(state =>
      follow(state === 'active'),
    );
    return () => {
      subscription.remove();
      follow(false);
    };
  }, [consent, enabled]);
}
