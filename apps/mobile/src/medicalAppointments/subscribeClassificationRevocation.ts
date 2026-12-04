import type { CalendarBridge } from '../calendar/types';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';

/** Calendar changes cancel pending imports; a real local data clear retires
 * settled results. Lock and app return keep the displayed results. */
export function subscribeClassificationRevocation(
  bridge: CalendarBridge,
  retire: () => void,
  cancelPending: () => void,
) {
  const calendar = bridge.addEventStoreListener(cancelPending);
  const clear = subscribeLocalDataClear(retire);
  return () => {
    calendar?.remove();
    clear();
  };
}
