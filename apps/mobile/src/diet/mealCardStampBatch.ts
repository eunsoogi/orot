import type {
  MealPhotoStampRequest,
  MealPhotoStampResult,
} from './mealPhotoNative';

type Pending = {
  readonly request: MealPhotoStampRequest;
  readonly current: () => boolean;
  readonly deliver: (result: MealPhotoStampResult) => void;
};
type Prepare = (
  requests: readonly MealPhotoStampRequest[],
  deliver: (id: string, result: MealPhotoStampResult) => void,
) => Promise<void>;
const unavailable: MealPhotoStampResult = {
  status: 'failed',
  reason: 'failed',
};

/** Group one frame's measured, visible cards. Retired revisions never publish,
 * and one pending thumbnail cannot hold back another thumbnail's delivery. */
export function createMealCardStampBatch(prepare: Prepare) {
  let queued: Pending[] = [];
  let scheduled = false;
  const inFlight = new Map<string, Pending[]>();
  const flush = () => {
    scheduled = false;
    const snapshot = queued;
    queued = [];
    const byID = new Map<string, Pending[]>();
    for (const item of snapshot) {
      if (!item.current()) continue;
      const previous = byID.get(item.request.id) ?? [];
      byID.set(
        item.request.id,
        previous[0]?.request.key === item.request.key
          ? [...previous, item]
          : [item],
      );
    }
    const entries = [...byID.entries()].filter(([id, targets]) => {
      const active = inFlight.get(id);
      if (
        active &&
        active[0]?.request.key === targets[0]?.request.key &&
        active.some(target => target.current())
      ) {
        active.push(...targets);
        return false;
      }
      inFlight.set(id, targets);
      return true;
    });
    for (let start = 0; start < entries.length; start += 64) {
      const group = new Map(entries.slice(start, start + 64));
      const receive = (id: string, result: MealPhotoStampResult) => {
        const targets = group.get(id);
        group.delete(id);
        if (inFlight.get(id) === targets) inFlight.delete(id);
        for (const target of targets ?? [])
          if (target.current()) target.deliver(result);
      };
      Promise.resolve()
        .then(() => {
          const owned: MealPhotoStampRequest[] = [];
          for (const [id, targets] of group) {
            // Ownership can retire after the frame but before this dispatch.
            // Do not start a protected read for an abandoned card.
            const target = targets.find(candidate => candidate.current());
            if (target) owned.push(target.request);
            else {
              group.delete(id);
              if (inFlight.get(id) === targets) inFlight.delete(id);
            }
          }
          if (owned.length) return prepare(owned, receive);
        })
        .catch(() => {})
        .finally(() => {
          for (const id of group.keys()) receive(id, unavailable);
        });
    }
  };
  return (item: Pending) => {
    queued.push(item);
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(flush);
  };
}
