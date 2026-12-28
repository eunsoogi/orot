import { useCallback, useEffect, useState } from 'react';
import {
  noUnifiedConsentChoices,
  unifiedConsentChoicesStore,
  type UnifiedConsentChoices,
} from '../../storage/unifiedConsentChoices';

type Status = 'loading' | 'ready' | 'unreadable' | 'unsaved';

/** The saved selections. A failed save returns its row to the stored state. */
export function useUnifiedConsentChoices() {
  const [choices, setChoices] = useState(noUnifiedConsentChoices);
  const [status, setStatus] = useState<Status>('loading');
  useEffect(() => {
    let live = true;
    unifiedConsentChoicesStore.read().then(
      saved => {
        if (!live) return;
        setChoices(saved);
        setStatus('ready');
      },
      () => {
        if (live) setStatus('unreadable');
      },
    );
    return () => {
      live = false;
    };
  }, []);
  const choose = useCallback(
    async (row: keyof UnifiedConsentChoices, selected: boolean) => {
      setChoices(current => ({ ...current, [row]: selected }));
      try {
        await unifiedConsentChoicesStore.choose({ [row]: selected });
        setStatus('ready');
      } catch {
        setChoices(current => ({ ...current, [row]: !selected }));
        setStatus('unsaved');
      }
    },
    [],
  );
  /** The reset itself already stored the withdrawal. */
  const showWithdrawn = useCallback(
    () => setChoices(current => ({ ...current, overseasTransfer: false })),
    [],
  );
  return { choices, status, choose, showWithdrawn };
}
