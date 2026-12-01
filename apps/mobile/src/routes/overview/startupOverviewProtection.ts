import type { ObserveOverviewProtectionRefusal } from '../../storage/overviewKeychainReadiness';

type PendingOwner = {
  generation: number;
  ownerCurrent: () => boolean;
  woke: boolean;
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
          (pending?.woke && pending.ownerCurrent())
        )
          return;
        pending = { generation, ownerCurrent, woke: false };
      };
    },
    takeWake(generation: number): boolean {
      if (
        !pending ||
        pending.woke ||
        pending.generation !== generation ||
        !pending.ownerCurrent()
      )
        return false;
      pending.woke = true;
      return true;
    },
  };
}
