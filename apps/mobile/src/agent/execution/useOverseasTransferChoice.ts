import { useEffect, useState } from 'react';
import {
  subscribeUnifiedConsentChoices,
  unifiedConsentChoicesStore,
} from '../../storage/unifiedConsentChoices';

/** The saved overseas consent. It follows a choice saved elsewhere, such as on a consent
 * sheet over the same page; what is shown stays until the new state was read. */
export function useOverseasTransferChoice() {
  const [selected, setSelected] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unreadable'>(
    'loading',
  );
  useEffect(() => {
    let latest = 0;
    const read = () => {
      const version = ++latest;
      unifiedConsentChoicesStore.read().then(
        saved => {
          if (version !== latest) return;
          setSelected(saved.overseasTransfer);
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
  return { selected, status };
}
