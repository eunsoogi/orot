import { useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { onDisplayReadable } from '../storage/unreadDisplay';

type Read = { readonly resumeMaintenance: boolean; readonly quiet: boolean };

/** Remembers the read of an opened memory that met a lock or failed, and reads
 * again after the unlock or a return. A detail that shows its content holds no
 * read, so those events never touch it. */
export function useUnreadMemoryDetail(
  enabled: boolean,
  readAgain: (resumeMaintenance: boolean, quiet: boolean) => void,
) {
  const held = useRef<Read | null>(null);
  const wake = useEffectEvent(() => {
    const read = held.current;
    if (!read || !enabled) return;
    held.current = null;
    readAgain(read.resumeMaintenance, read.quiet);
  });
  useEffect(() => onDisplayReadable(() => wake()), []);
  useEffect(() => wake(), [enabled]);
  return useMemo(
    () => ({
      /** A quiet follow-up never replaces the first read of the content. */
      hold(read: Read) {
        if (!held.current || !read.quiet) held.current = read;
      },
      release() {
        held.current = null;
      },
    }),
    [],
  );
}
