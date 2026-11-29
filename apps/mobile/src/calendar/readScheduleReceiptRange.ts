import { AppState } from 'react-native';
import { readCalendarRangeSnapshot } from './calendarRangeSnapshot';
import type { CalendarRangeBridge } from './types';
import {
  isScheduleSourceToken,
  type NativeScheduleSource,
} from './useScheduleTimelineNativeSource';

/** Read the receipt and events from the same native result. No generic EventKit
 * fallback, cached geometry number, independent stamp, or inferred coverage can admit it. */
export async function readScheduleReceiptRange(
  bridge: CalendarRangeBridge,
  source: NativeScheduleSource,
  start: string,
  end: string,
  signal: AbortSignal,
) {
  const list = bridge.listScheduleEventsInRange;
  const active = () => source.current() && AppState.currentState === 'active';
  if (!active() || !list) throw new Error('schedule_source_unavailable');
  let receipt: string | undefined;
  const exact: CalendarRangeBridge = {
    addEventStoreListener: listener => bridge.addEventStoreListener(listener),
    listEventsInRange: async (from, to) => {
      if (!active() || from !== start || to !== end)
        throw new Error('schedule_source_changed');
      const result = await list(from, to, source.value);
      if (!active() || !isScheduleSourceToken(result.sourceReceipt))
        throw new Error('schedule_source_receipt_unavailable');
      receipt = result.sourceReceipt;
      return result;
    },
  };
  const snapshot = await readCalendarRangeSnapshot(exact, start, end, signal);
  if (!active() || !receipt) {
    snapshot.dispose();
    throw new Error('schedule_source_changed');
  }
  return { snapshot, receipt };
}
