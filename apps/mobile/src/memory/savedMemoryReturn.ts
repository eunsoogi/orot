import type { RefObject } from 'react';
import { AppState } from 'react-native';
import { hasAppointmentPreparationSnapshotSurface } from '../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
const owners = new WeakMap<readonly unknown[], () => boolean>();
export function bindSavedMemoryDatabase(
  rows: readonly unknown[],
  current: () => boolean,
) {
  owners.set(rows, current);
}
export function savedMemoryDatabaseOwner(rows: readonly unknown[]) {
  return owners.get(rows);
}
export type SavedMemoryReturnOwner = {
  canDisplay: () => boolean;
};

export function observeSavedMemoryReturn({
  enabled,
  active,
  settled,
  confirmPending,
  setBlocked,
  close,
  invalidate,
  refresh,
}: {
  enabled: boolean;
  active: RefObject<boolean>;
  settled: RefObject<SavedMemoryReturnOwner | undefined>;
  confirmPending: RefObject<boolean>;
  setBlocked: (value: boolean) => void;
  close: () => void;
  invalidate: () => void;
  refresh: () => Promise<void>;
}) {
  let revision = 0;
  const native = conversationExecutionNative();
  const foreground = (phase: string) => {
    const request = ++revision;
    const exact = settled.current;
    active.current = enabled && phase === 'active';
    if (!active.current) {
      if (
        enabled &&
        hasAppointmentPreparationSnapshotSurface &&
        native?.bridgeAvailable &&
        exact?.canDisplay() &&
        (phase === 'inactive' || phase === 'background')
      ) {
        confirmPending.current = true;
        setBlocked(true);
      } else close();
      return;
    }
    if (!exact || !confirmPending.current) {
      if (!exact) {
        setBlocked(false);
        refresh().catch(() => undefined);
      }
      return;
    }
    if (!exact.canDisplay()) return invalidate();
    const prove = async () => {
      const available = await native
        ?.protectedDataAvailable()
        .catch(() => null);
      if (revision !== request || settled.current !== exact || !active.current)
        return;
      if (!exact.canDisplay() || available === false) invalidate();
      else if (available === true && native?.currentPhase?.() === 'active') {
        confirmPending.current = false;
        setBlocked(false);
      }
    };
    prove().catch(() => undefined);
  };
  const app = AppState.addEventListener('change', foreground);
  const protection = native?.bridgeAvailable
    ? native.subscribe(event => {
        if (event.kind === 'protectedData' && !event.available) invalidate();
      })
    : undefined;
  foreground(AppState.currentState ?? 'unknown');
  return () => {
    ++revision;
    app.remove();
    protection?.();
  };
}
