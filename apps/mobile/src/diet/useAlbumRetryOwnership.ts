import { useEffect, useRef } from 'react';
import type { AlbumRetrySelection } from './albumRetrySelection';
import type { DietJobAccess } from './useDietJobAccess';

type Held = {
  selection: AlbumRetrySelection;
  controller: AbortController;
};

/** A route holds only its own failed originals, including across interruptions. */
export function useAlbumRetryOwnership(access: DietJobAccess) {
  const held = useRef<Held | null>(null);

  function clear(selection = held.current?.selection) {
    if (!selection || held.current?.selection !== selection) return;
    const entry = held.current;
    held.current = null;
    entry.controller.abort();
    selection.release();
  }

  useEffect(
    () => () => {
      const entry = held.current;
      held.current = null;
      entry?.controller.abort();
      entry?.selection.release();
    },
    [],
  );

  return {
    clear,
    adopt(
      selection: AlbumRetrySelection | undefined,
      owned: () => boolean = () => true,
      onEnded: () => void = () => {},
    ) {
      if (!selection || held.current?.selection === selection) return;
      clear();
      const entry = { selection, controller: new AbortController() };
      held.current = entry;
      access
        .untilEnded(entry.controller.signal, owned)
        .then(() => {
          if (held.current === entry) {
            clear(selection);
            onEnded();
          }
        })
        .catch(() => undefined);
    },
    /** An accepted same-workflow navigation transfers rather than discards the handles. */
    transfer(selection: AlbumRetrySelection | undefined) {
      if (!selection || held.current?.selection !== selection) return;
      const entry = held.current;
      held.current = null;
      entry.controller.abort();
    },
  };
}
