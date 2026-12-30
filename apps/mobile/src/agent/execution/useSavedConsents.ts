import { useCallback, useEffect, useRef, useState } from 'react';
import {
  subscribeTransferConsents,
  transferConsentStored,
} from '../../storage/storedTransferConsent';
import {
  subscribeUnifiedConsentChoices,
  unifiedConsentChoicesStore,
} from '../../storage/unifiedConsentChoices';
import { withdrawalUnfinished } from '../../storage/withdrawalMarks';

/** One saved consent. It follows a change made elsewhere, such as on a consent sheet over
 * the same page; what is shown stays until the new state was read. */
function useSavedConsent(
  read: () => Promise<boolean>,
  subscribe: (listener: () => void) => () => void,
) {
  const [selected, setSelected] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unreadable'>(
    'loading',
  );
  const latest = useRef(0);
  const readAgain = useCallback(async () => {
    const version = ++latest.current;
    try {
      const saved = await read();
      if (version !== latest.current) return;
      setSelected(saved);
      setStatus('ready');
    } catch {
      if (version === latest.current) setStatus('unreadable');
    }
  }, [read]);
  useEffect(() => {
    readAgain();
    const stop = subscribe(readAgain);
    return () => {
      latest.current += 1;
      stop();
    };
  }, [readAgain, subscribe]);
  return { selected, status, readAgain };
}

// A withdrawal that was left unfinished keeps its own row ticked, so it can be tried again.
const transferShown = async () =>
  (await withdrawalUnfinished('transfers')) || transferConsentStored();
const overseasShown = async () =>
  (await withdrawalUnfinished('overseas')) ||
  (await unifiedConsentChoicesStore.read()).overseasTransfer;

/** Both consents of the settings as they are stored now. */
export function useSavedConsents() {
  const transfer = useSavedConsent(transferShown, subscribeTransferConsents);
  const overseas = useSavedConsent(
    overseasShown,
    subscribeUnifiedConsentChoices,
  );
  return {
    transfer,
    overseas,
    readAgain: async () => {
      await Promise.all([transfer.readAgain(), overseas.readAgain()]);
    },
  };
}
