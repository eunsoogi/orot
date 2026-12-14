import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { dietDayOwnerCurrent, type DietDayAdmission } from './dietDayHandoff';
import type { DietDay } from './dietRepository';

export type DietDayPresentation = Pick<
  DietDayAdmission,
  'current' | 'end' | 'subscribe'
>;

/** Observe a loaded day's presentation, independently of its one-use handoff.
 * Ordinary tab/background transitions are not native protected-data loss. */
export function prepareDietDayPresentation() {
  let active = true;
  const listeners = new Set<() => void>();
  const unsubscribes: (() => void)[] = [];
  const keep = (unsubscribe: () => void) => {
    if (active) unsubscribes.push(unsubscribe);
    else unsubscribe();
  };
  const end = () => {
    if (!active) return;
    active = false;
    for (const unsubscribe of unsubscribes) {
      try {
        unsubscribe();
      } catch {
        /* Listener disposal must not keep totals visible. */
      }
    }
    for (const listener of listeners) listener();
    listeners.clear();
  };
  let protection: ReturnType<typeof createNativeProtectedDataWitness>;
  try {
    protection = createNativeProtectedDataWitness();
    if (protection) keep(protection.subscribeToLoss(end, false));
    keep(subscribeLocalDataClear(end));
    keep(subscribeLocalSourceDeletion(end, 'local'));
  } catch {
    protection = null;
    end();
  }
  return {
    end,
    confirmAvailable: () => protection?.confirmAvailable(),
    bind(day: DietDay): DietDayPresentation {
      return {
        end,
        current: () => active && dietDayOwnerCurrent(day),
        subscribe(listener) {
          if (!active) return () => {};
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
    },
  };
}
