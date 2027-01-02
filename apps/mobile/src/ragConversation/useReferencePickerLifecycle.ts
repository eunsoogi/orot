import { useLayoutEffect } from 'react';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { useRootConversationVisibilitySubscription } from './ConversationSessionsContext';
import type { ConversationSessions } from './conversationSessionTypes';

/** Every event that can end or pause an open picker, in one place. The callbacks
 * must be stable; unmounting or disabling the picker closes it. A choice that is
 * already in the composer is not touched here: its holder follows its source. */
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
  /** Ends the Sends of this composer because all data was cleared. */
  readonly stop: () => void;
  /** App switch or lock: pause the picker without removing displayed content.
   * A running Send goes on. */
  readonly suspend: () => void;
  /** A source is gone, so the open picker may show a removed row. */
  readonly deleted: (ids?: ReadonlySet<string>) => void;
}) {
  const root = useRootConversationVisibilitySubscription();
  useLayoutEffect(() => {
    if (!enabled) return;
    const cleared = () => {
      close();
      stop();
    };
    // The session, its draft photos or its owner changed.
    const changed = () => {
      if (picker.current && !current({ purpose: 'display' })) close();
    };
    const stops = [
      store.subscribe(changed),
      store.directPhotoDrafts.interrupt(close, suspend),
      store.directPhotoDrafts.subscribe(changed),
      store.photoDrafts.subscribe(changed),
      subscribeLocalDataClear(cleared),
      subscribeLocalSourceDeletion((_origin, ids) => deleted(ids)),
      root?.(visible => {
        if (!visible) close();
      }),
    ];
    return () => {
      stops.forEach(unsubscribe => unsubscribe?.());
      close();
    };
  }, [store, enabled, picker, current, close, stop, suspend, deleted, root]);
}
