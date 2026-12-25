import { useLayoutEffect } from 'react';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { useRootConversationVisibilitySubscription } from './ConversationSessionsContext';
import type { ConversationSessions } from './conversationSessionTypes';

/** Every event that can end or pause an open picker, in one place. The callbacks
 * must be stable; unmounting or disabling the picker closes it. A choice that is
 * already in the composer stays through all of them but a clear of the data. */
export function useReferencePickerLifecycle({
  store,
  enabled,
  picker,
  current,
  close,
  stop,
  suspend,
  deleted,
}: {
  readonly store: ConversationSessions;
  readonly enabled: boolean;
  /** The open picker, or null while none is open. */
  readonly picker: { readonly current: unknown };
  /** Whether this composer still owns what its picker shows. */
  readonly current: (options: { purpose: 'display' }) => boolean;
  readonly close: () => void;
  /** Ends the Sends of this composer; what they held stays in it. */
  readonly stop: () => void;
  /** App switch or lock: stop new work without removing displayed content. */
  readonly suspend: () => void;
  readonly deleted: (ids?: ReadonlySet<string>) => void;
}) {
  const root = useRootConversationVisibilitySubscription();
  useLayoutEffect(() => {
    if (!enabled) return;
    const leave = () => {
      close();
      stop();
    };
    // The session, its draft photos or its owner changed.
    const changed = () => {
      if (picker.current && !current({ purpose: 'display' })) close();
    };
    const stops = [
      store.subscribe(changed),
      store.directPhotoDrafts.interrupt(leave, suspend),
      store.directPhotoDrafts.subscribe(changed),
      store.photoDrafts.subscribe(changed),
      subscribeLocalDataClear(() => {
        leave();
        store.directPhotoDrafts.documents.clear();
      }),
      subscribeLocalSourceDeletion((_origin, ids) => deleted(ids)),
      root?.(visible => {
        if (!visible) leave();
      }),
    ];
    return () => {
      stops.forEach(unsubscribe => unsubscribe?.());
      leave();
    };
  }, [store, enabled, picker, current, close, stop, suspend, deleted, root]);
}
