import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { pendingPresentationRead } from '../../storage/pendingPresentationRead';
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
    let acquired: HealthPatternReadOwner | undefined;
    let stop: (() => void) | undefined;
    let retired = false;
    const release = () => {
      if (retired) return;
      retired = true;
      stop?.();
      acquired?.dispose();
    };
    const retire = () => {
      if (retired) return;
      release();
      setAcquisition('settled');
      setOwned(previous =>
        previous?.read === acquired ? undefined : previous,
      );
    };
    const begin = () => {
      if (retired) return;
      if (!ownsRoute()) return retire();
      if (!canAct() || stop) return;
      setAcquisition('pending');
      stop = pendingPresentationRead(
        async signal => {
          const current = () => !retired && !signal.aborted && ownsRoute();
          if (!current()) return;
          // A different tab may now cover this route. Wait for selection before
          // retrying admission. An already acquired owner has no wake listener.
          if (!canAct()) {
            stop = undefined;
            return;
          }
          const read = await capability.acquire({
            signal,
            store,
            isCurrent: current,
            retire() {
              if (!signal.aborted) retire();
            },
          });
          if (!current()) {
            read?.dispose();
            return;
          }
          setAcquisition('settled');
          if (!read) return;
          acquired = read;
          setOwned({ read, end: recentHealthContextWindow(1) });
        },
        () => {
          if (!retired && ownsRoute()) setAcquisition('settled');
        },
      );
      if (retired) stop();
    };
    const unsubscribe = subscribe(begin);
    begin();
    return () => {
      unsubscribe();
      release();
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
