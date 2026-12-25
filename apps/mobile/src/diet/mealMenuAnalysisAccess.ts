/** Whether the analysis can work now. Leaving the app or a lock only pauses it. */
export interface MealMenuAnalysisAccess {
  /** False in the background and while the device is locked. */
  readonly open: () => boolean;
  /** Grows with every pause, so work can tell a cut from a real failure. */
  readonly pauses: () => number;
  /** Waits for the app to be active with readable data; false once `signal` aborts. */
  readonly ready: (signal: AbortSignal) => Promise<boolean>;
}

/**
 * The one switch for a request that a pause cut off without an answer. An error that the
 * service replied with is an answer. `true` sends its
 * photos (at most three) again after the return; `false` leaves them out and goes on
 * with the next photos. Photos that never left the device are sent either way.
 * A request that is merely silent after the return is not cut off: it may only be slow, so
 * it waits for its answer, an error or `건너뛰기` and is never sent twice.
 */
export const RESEND_CUT_OFF_REQUEST = true;

export const alwaysOpen: MealMenuAnalysisAccess = {
  open: () => true,
  pauses: () => 0,
  ready: async signal => !signal.aborted,
};

/** Runs local work, and again after the return when a pause broke it. */
export async function throughPauses<T>(
  access: MealMenuAnalysisAccess,
  signal: AbortSignal,
  work: () => Promise<T>,
  done: (result: T) => boolean = () => true,
): Promise<T> {
  for (;;) {
    const ready = await access.ready(signal);
    const before = access.pauses();
    // Data can become unreadable before the lock event arrives, so ask again first.
    const cut = async () =>
      ready && (await access.ready(signal)) && access.pauses() !== before;
    try {
      const result = await work();
      if (done(result) || !(await cut())) return result;
    } catch (error) {
      if (!(await cut())) throw error;
    }
  }
}

/** The access state behind `useDietMenuAnalysisAccess`, which reports the native events. */
export function createMealMenuAnalysisAccess(device: {
  /** Inactive counts as away: nothing new starts, but a request on its way goes on. */
  readonly away: () => boolean;
  readonly background: () => boolean;
  /** `null` when this device cannot tell. */
  readonly readable: () => Promise<boolean | null>;
}) {
  let locked = false;
  let pauses = 0;
  let changes = 0;
  const waiting = new Set<() => void>();
  const wake = () => {
    changes++;
    const ready = [...waiting];
    waiting.clear();
    for (const resume of ready) resume();
  };
  const nextChange = (signal: AbortSignal) =>
    new Promise<void>(resolve => {
      const resume = () => {
        signal.removeEventListener('abort', resume);
        waiting.delete(resume);
        resolve();
      };
      signal.addEventListener('abort', resume, { once: true });
      waiting.add(resume);
    });
  const access: MealMenuAnalysisAccess = {
    open: () => !locked && !device.background(),
    pauses: () => pauses,
    async ready(signal) {
      while (!signal.aborted) {
        const seen = changes;
        if (!locked && !device.away()) {
          const readable = await device.readable();
          if (readable === false) pauses++;
          else if (changes === seen) return !signal.aborted;
        }
        if (changes === seen && !signal.aborted) await nextChange(signal);
      }
      return false;
    },
  };
  return {
    access,
    phaseChanged() {
      if (device.background()) pauses++;
      wake();
    },
    lockChanged(next: boolean) {
      locked = next;
      if (next) pauses++;
      wake();
    },
  };
}
