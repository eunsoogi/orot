import { useLayoutEffect } from 'react';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { useRootConversationVisibilitySubscription } from './ConversationSessionsContext';
import type { ConversationSessions } from './conversationSessionTypes';

/** Every event that can end or pause a draft-owned picker, in one place. The
 * callbacks must be stable; unmounting or disabling the picker clears it. */
export function useReferencePickerLifecycle({
  store,
  enabled,
  observe,
  clear,
  suspend,
  deleted,
}: {
  readonly store: ConversationSessions;
  readonly enabled: boolean;
  /** The session, its draft photos or its owner changed. */
  readonly observe: () => void;
  readonly clear: () => void;
  /** App switch or lock: stop new work without removing displayed content. */
  readonly suspend: () => void;
  readonly deleted: (ids?: ReadonlySet<string>) => void;
}) {
  const root = useRootConversationVisibilitySubscription();
  useLayoutEffect(() => {
    if (!enabled) return;
    const changed = () => observe();
    const stops = [
      store.subscribe(changed),
      store.directPhotoDrafts.interrupt(clear, suspend),
      store.directPhotoDrafts.subscribe(changed),
      store.photoDrafts.subscribe(changed),
      subscribeLocalDataClear(clear),
      subscribeLocalSourceDeletion((_origin, ids) => deleted(ids)),
      root?.(visible => {
        if (!visible) clear();
      }),
    ];
    return () => {
      stops.forEach(stop => stop?.());
      clear();
    };
  }, [store, observe, enabled, clear, suspend, deleted, root]);
}
