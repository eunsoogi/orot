import { useEffect, useRef, useState } from 'react';

/**
 * Runs one add-and-save at a time. `saving` stays true through the whole run, including a
 * retry question, so it outlasts the picker's own busy flag. State updates land on the next
 * render, so a ref blocks a second tap in the same frame. The task learns whether the screen
 * is still mounted before it touches screen state.
 */
export function useDietAddLock() {
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = async (task: (isMounted: () => boolean) => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    try {
      await task(() => mounted.current);
    } finally {
      running.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return { saving, run };
}
