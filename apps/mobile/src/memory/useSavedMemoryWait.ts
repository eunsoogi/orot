import { useCallback, useMemo, useRef } from 'react';
import { reportSavedMemoryRead } from './savedMemoryReadDiagnostics';

const READ_WAIT_MS = 10_000;

/** The longest wait for one saved-memory read before the screen offers Retry. */
export function useSavedMemoryWait() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const cancel = useCallback(() => {
    if (timer.current !== null)
      reportSavedMemoryRead('saved_memory_wait', 'cancelled');
    clear();
  }, [clear]);
  const start = useCallback(
    (expired: () => void) => {
      cancel();
      reportSavedMemoryRead('saved_memory_wait', 'started');
      timer.current = setTimeout(() => {
        timer.current = null;
        expired();
      }, READ_WAIT_MS);
    },
    [cancel],
  );
  return useMemo(() => ({ start, cancel, clear }), [start, cancel, clear]);
}
