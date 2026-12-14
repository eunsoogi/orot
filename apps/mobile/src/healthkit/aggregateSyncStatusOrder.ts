export interface AggregateSyncStatusOrder {
  readonly superseded: () => boolean;
  readonly committed: () => void;
}

interface StatusLane {
  issued: number;
  confirmed: number;
}

const statusLanes = new WeakMap<object, StatusLane>();

/** The exact repository owns attempt order. The protected native writer checks
 * and advances it under its existing exclusive admission, not a new queue. */
export function beginAggregateSyncStatus(
  repository: object,
): AggregateSyncStatusOrder {
  let lane = statusLanes.get(repository);
  if (!lane) {
    lane = { issued: 0, confirmed: 0 };
    statusLanes.set(repository, lane);
  }
  const active = lane;
  const order = ++active.issued;
  return {
    superseded: () => active.confirmed >= order,
    committed: () => {
      active.confirmed = Math.max(active.confirmed, order);
    },
  };
}
