import type { CalendarBridge } from '../calendar/types';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';

/** Settled results still depend on the source calendar and local protection. */
export function subscribeClassificationRevocation(
  bridge: CalendarBridge,
  retire: () => void,
) {
  const calendar = bridge.addEventStoreListener(retire);
  const clear = subscribeLocalDataClear(retire);
  const protection = conversationExecutionNative();
  let revision = 0;
  const native = protection?.subscribe(event => {
    const request = ++revision;
    if (event.kind === 'protectedData' && !event.available) retire();
    if (event.kind === 'foreground' && protection.bridgeAvailable) {
      protection
        .protectedDataAvailable()
        .then(available => {
          if (request === revision && available === false) retire();
        })
        .catch(() => undefined);
    }
  });
  return () => {
    revision += 1;
    calendar?.remove();
    clear();
    native?.();
  };
}
