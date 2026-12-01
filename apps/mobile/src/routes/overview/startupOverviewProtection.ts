import type { ObserveOverviewProtectionRefusal } from '../../storage/overviewKeychainReadiness';

type PendingOwner = {
  generation: number;
  ownerCurrent: () => boolean;
  wake: 'awaiting-notification' | 'ready' | 'consumed';
};

export type StartupOverviewProtection = ReturnType<
  typeof createStartupOverviewProtection
>;

/** Only an authoritative positive notification may wake this exact refused
 * owner, once. A new database owner does not inherit the previous demand. */
export function createStartupOverviewProtection() {
  let pending: PendingOwner | undefined;
  return {
    clear() {
      pending = undefined;
    },
    observe(
      generation: number,
      visible: () => boolean,
    ): ObserveOverviewProtectionRefusal {
      return ownerCurrent => {
        if (
          !visible() ||
          !ownerCurrent() ||
          (pending?.ownerCurrent() &&
            (pending.generation === generation || pending.wake === 'consumed'))
        )
          return;
        pending = { generation, ownerCurrent, wake: 'awaiting-notification' };
      };
    },
    noteAvailable(generation: number) {
      if (
        pending?.generation === generation &&
        pending.wake === 'awaiting-notification' &&
        pending.ownerCurrent()
      )
        pending.wake = 'ready';
    },
    takeWake(generation: number): boolean {
      if (
        !pending ||
        pending.wake !== 'ready' ||
        pending.generation !== generation ||
        !pending.ownerCurrent()
      )
        return false;
      pending.wake = 'consumed';
      return true;
    },
  };
}
