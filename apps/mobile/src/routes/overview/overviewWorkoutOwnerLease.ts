import type { acquireIndependentReadEpoch } from '../../storage/protectedReadEpoch';

type Lease = NonNullable<ReturnType<typeof acquireIndependentReadEpoch>>;

/** At a Glance workout heart rate is bound to its database owner only.
 * Unrelated writes, such as Conversation tool events, neither refuse, delay
 * nor retire it. Workout imports, deletions and clears reach the card through
 * `overviewHeartSourceLifecycle.ts`; a replaced owner still retires it. */
export function overviewWorkoutOwnerLease(ownerCurrent: () => boolean): Lease {
  let active = true;
  return {
    current: () => active && ownerCurrent(),
    temporarilyBlocked: () => false,
    beginPhysicalReader: () => undefined,
    beforeDispatch: () => undefined,
    dispose() {
      active = false;
    },
  };
}
