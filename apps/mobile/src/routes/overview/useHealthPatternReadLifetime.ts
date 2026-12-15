import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { recentHealthContextWindow } from '../../healthEvidence/healthContext/window';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type {
  HealthPatternReadOwner,
  HealthPatternRouteCapability,
} from './healthPatternScreenTypes';

type AdmittedPattern = {
  readonly read: HealthPatternReadOwner;
  readonly end: ReturnType<typeof recentHealthContextWindow>;
};

/** A transient action gate can pause, not retire, an already admitted presentation. */
export function useHealthPatternReadLifetime({
  capability,
  canAct,
  ownsRoute,
  subscribe,
  store,
  setAcquisition,
  setOwned,
}: {
  readonly capability: HealthPatternRouteCapability;
  readonly canAct: () => boolean;
  readonly ownsRoute: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  readonly store: ConversationSessions;
  readonly setAcquisition: Dispatch<SetStateAction<'pending' | 'settled'>>;
  readonly setOwned: Dispatch<SetStateAction<AdmittedPattern | undefined>>;
}) {
  useEffect(() => {
    const operation = new AbortController();
    let acquired: HealthPatternReadOwner | undefined;
    const current = () => !operation.signal.aborted && ownsRoute();
    let inFlight = false;
    // The action gate starts admission; it cannot tear down an admitted view.
    const begin = () => {
      if (!current()) {
        operation.abort();
        setOwned(undefined);
        return;
      }
      if (!canAct() || inFlight || acquired) return;
      inFlight = true;
      setAcquisition('pending');
      capability
        .acquire({
          signal: operation.signal,
          store,
          isCurrent: current,
          retire() {
            operation.abort();
            setAcquisition('settled');
            setOwned(previous =>
              previous?.read === acquired ? undefined : previous,
            );
          },
        })
        .then(read => {
          if (current()) setAcquisition('settled');
          if (!read || !current()) {
            read?.dispose();
            return;
          }
          acquired = read;
          setOwned({ read, end: recentHealthContextWindow(1) });
        })
        .catch(() => {
          if (current()) setAcquisition('settled');
        })
        .finally(() => {
          inFlight = false;
        });
    };
    const stop = subscribe(begin);
    begin();
    return () => {
      operation.abort();
      acquired?.dispose();
      stop();
    };
  }, [
    capability,
    canAct,
    ownsRoute,
    setAcquisition,
    setOwned,
    subscribe,
    store,
  ]);
}
