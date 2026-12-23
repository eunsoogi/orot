import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { CalendarBridge } from './types';
import { createSettingsCalendarSync } from './settingsCalendarSync';
import type { CalendarAutoSyncState } from './calendarAutoSync';
import {
  acquireSharedCalendarAutoSync,
  getSharedCalendarAutoSyncController,
} from './sharedCalendarAutoSync';

export interface CalendarAutoSyncActions extends CalendarAutoSyncState {
  readonly syncFromSettings?: ReturnType<typeof createSettingsCalendarSync>;
  readonly refresh: () => Promise<void>;
  readonly requestAccess: () => Promise<
    import('./types').CalendarAccessState | null
  >;
}

/** Connects the shared EventKit sync owner to React without starting a second listener per screen. */
export function useCalendarAutoSync(
  bridge: CalendarBridge,
  enabled = true,
): CalendarAutoSyncActions {
  const controller = useMemo(
    () => getSharedCalendarAutoSyncController(bridge),
    [bridge],
  );
  const syncFromSettings = useMemo(
    () => createSettingsCalendarSync(controller),
    [controller],
  );
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  useEffect(() => {
    if (!enabled) return;
    return acquireSharedCalendarAutoSync(bridge);
  }, [bridge, enabled]);

  return {
    ...snapshot,
    syncFromSettings,
    refresh: controller.refresh,
    requestAccess: controller.requestAccess,
  };
}
