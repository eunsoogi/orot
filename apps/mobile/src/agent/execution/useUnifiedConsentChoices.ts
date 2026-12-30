import { useCallback, useEffect, useState } from 'react';
import {
  noUnifiedConsentChoices,
  subscribeUnifiedConsentChoices,
  unifiedConsentChoicesStore,
  type UnifiedConsentChoices,
} from '../../storage/unifiedConsentChoices';
import { settleMealRecordSharing } from './mealRecordSharing';

type Status = 'loading' | 'ready' | 'unreadable' | 'unsaved';

/** The saved selections. They follow a choice saved elsewhere, such as on a consent
 * sheet over the same page; what is shown stays until the new state was read. A failed
 * save returns its row to the stored state. */
export function useUnifiedConsentChoices() {
  const [choices, setChoices] = useState(noUnifiedConsentChoices);
  const [status, setStatus] = useState<Status>('loading');
  useEffect(() => {
    let latest = 0;
    const read = () => {
      const version = ++latest;
      unifiedConsentChoicesStore.read().then(
        saved => {
          if (version !== latest) return;
          setChoices(saved);
          setStatus('ready');
        },
        () => {
          if (version === latest) setStatus('unreadable');
        },
      );
    };
    read();
    const stop = subscribeUnifiedConsentChoices(read);
    return () => {
      latest = -1;
      stop();
    };
  }, []);
  const choose = useCallback(
    async (row: keyof UnifiedConsentChoices, selected: boolean) => {
      setChoices(current => ({ ...current, [row]: selected }));
      try {
        if (row === 'overseasTransfer' && selected)
          await settleMealRecordSharing();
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
