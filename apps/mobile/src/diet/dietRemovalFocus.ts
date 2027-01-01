import { useCallback, useContext, useSyncExternalStore } from 'react';
import { NativeRemovalViewContext } from '../navigation/navigationNativeRemovalView';
import type { DietSession } from './dietSession';

type Receipt = {
  readonly notice: NonNullable<
    ReturnType<DietSession['getState']>['deletionNotice']
  >;
  readonly dispose: () => void;
  ready: boolean;
};
const receipts = new WeakMap<DietSession, Receipt>();
const observers = new WeakMap<DietSession, Set<() => void>>();
const emit = (session: DietSession) =>
  observers.get(session)?.forEach(callback => callback());

/** The storage operation has already succeeded; hold only VoiceOver presentation. */
export function useDietRemovalFocus() {
  const view = useContext(NativeRemovalViewContext);
  return useCallback(
    (
      session: DietSession,
      routeKey: string | undefined,
      notice: Receipt['notice'],
    ) => {
      receipts.get(session)?.dispose();
      if (!view || !routeKey) return () => {};
      const stop = view.listen(routeKey, () => {
        if (receipts.get(session) !== receipt) return;
        receipt.ready = true;
        emit(session);
      });
      const receipt: Receipt = {
        notice,
        ready: false,
        dispose() {
          stop();
          if (receipts.get(session) === receipt) receipts.delete(session);
        },
      };
      receipts.set(session, receipt);
      return () => {
        // A failed pop may someday be retried; it must not focus early.
        stop();
      };
    },
    [view],
  );
}

/** New deletions cannot inherit another deletion's unfinished native transition. */
export function useDietRemovalReady(
  session: DietSession,
  notice: Receipt['notice'] | null,
) {
  const subscribe = useCallback(
    (callback: () => void) => {
      const listening = observers.get(session) ?? new Set();
      observers.set(session, listening);
      listening.add(callback);
      const stop = session.subscribe(callback);
      return () => {
        stop();
        listening.delete(callback);
      };
    },
    [session],
  );
  const admitted = () => {
    const receipt = receipts.get(session);
    return receipt?.notice !== notice || receipt.ready;
  };
  return useSyncExternalStore(subscribe, admitted, admitted);
}
