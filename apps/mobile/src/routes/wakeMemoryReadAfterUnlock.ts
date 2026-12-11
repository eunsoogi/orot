import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { isOverviewKeychainTemporarilyLocked } from '../storage/overviewKeychainReadiness';

export type MemoryUnlockRead = {
  current(): boolean;
  confirm(): Promise<boolean>;
};

/** A known Keychain lock may wake one new read. The event is not permission,
 * and ordinary scene, route and foreground transitions never trigger it. */
export function wakeMemoryReadAfterUnlock(
  cause: unknown,
  current: () => boolean,
  refresh: (recovery: MemoryUnlockRead) => Promise<void>,
): (() => void) | undefined {
  if (!isOverviewKeychainTemporarilyLocked(cause)) return;
  try {
    const protection = createNativeProtectedDataWitness();
    if (!protection) return;
    let active = true;
    let checking = false;
    let loss = 0;
    let used = false;
    const wake = async () => {
      if (
        !active ||
        checking ||
        used ||
        !current() ||
        !protection.isForeground()
      )
        return;
      checking = true;
      const observed = loss;
      const stillCurrent = () =>
        active && observed === loss && current() && protection.isForeground();
      const nativeGeneration = bindLocalProtectedDataGeneration();
      const confirm = async () =>
        stillCurrent() &&
        (await nativeGeneration?.()) === true &&
        stillCurrent();
      try {
        if (await confirm()) {
          used = true;
          // Keep observing native loss through the guarded UI publication.
          await refresh({ current: stillCurrent, confirm });
        }
      } catch {
        // An unreadable native witness cannot re-admit storage.
      } finally {
        if (used) stop();
        checking = false;
      }
    };
    const remove = protection.subscribeToLoss(
      () => {
        loss++;
      },
      true,
      () => {
        void wake();
      },
    );
    function stop() {
      if (!active) return;
      active = false;
      remove();
    }
    return stop;
  } catch {
    // The existing explicit Retry remains available if observation cannot start.
    return;
  }
}
