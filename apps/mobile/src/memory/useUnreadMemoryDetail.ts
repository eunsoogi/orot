import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createDisplayReads } from '../storage/unreadDisplay';

type Read = { readonly resumeMaintenance: boolean; readonly quiet: boolean };

/** Remembers the read of an opened memory that met a lock or failed, and reads
 * again after the unlock or a return. A detail that shows its content holds no
 * read, so those events never touch it. */
export function useUnreadMemoryDetail(
  enabled: boolean,
  readAgain: (resumeMaintenance: boolean, quiet: boolean) => void,
) {
  const held = useRef<Read | null>(null);
  const [display] = useState(createDisplayReads);
  const [wakes, setWakes] = useState(0);
  const wake = useEffectEvent(() => {
    const read = held.current;
    if (!read || !enabled) return;
    held.current = null;
    readAgain(read.resumeMaintenance, read.quiet);
  });
  useLayoutEffect(() => display.onReadable(() => wake()), [display]);
  useEffect(() => wake(), [enabled, wakes]);
  return useMemo(() => {
    /** A quiet follow-up never replaces the first read of the content. */
    const hold = (read: Read) => {
      if (!held.current || !read.quiet) held.current = read;
    };
    return {
      begin: (resumeMaintenance: boolean, quiet: boolean) => ({
        resumeMaintenance,
        quiet,
        ...display.begin(),
      }),
      hold,
      /** The lock or the departure that this read met is already over. */
      again(read: Read) {
        hold(read);
        setWakes(previous => previous + 1);
      },
      release() {
        held.current = null;
      },
    };
  }, [display]);
}
