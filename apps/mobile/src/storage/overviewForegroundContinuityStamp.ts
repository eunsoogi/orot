type Stamp = Readonly<{ lock: string; window: string; active: number }>;
type StampBridge = { overviewChartForegroundStamp?: () => Promise<unknown> };
export type WaitForOverviewChartForeground = (
  signal: AbortSignal,
  current: () => boolean,
) => Promise<boolean>;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function stamped(value: unknown): Stamp | undefined {
  if (!value || typeof value !== 'object') return;
  const { lock, window, active } = value as Partial<Stamp>;
  if (
    typeof lock !== 'string' ||
    !uuid.test(lock) ||
    typeof window !== 'string' ||
    !uuid.test(window) ||
    typeof active !== 'number' ||
    !Number.isSafeInteger(active) ||
    active < 1
  )
    return;
  return { lock, window, active };
}

/** The first method is dispatched at physical chart admission, not after the
 * foreground check. A returned snapshot never substitutes its resume phase. */
export function bindOverviewForegroundStamp(
  bridge: StampBridge | undefined,
  current: () => boolean,
  resumeReady?: WaitForOverviewChartForeground,
) {
  if (typeof bridge?.overviewChartForegroundStamp !== 'function') return;
  const read = bridge.overviewChartForegroundStamp.bind(bridge);
  async function sample() {
    try {
      if (current()) return stamped(await read());
    } catch {
      // Missing native state cannot authorize a retained chart.
    }
  }
  let anchor: Stamp | undefined;
  let acceptedActive = 0;
  const activeByRequest = new WeakMap<AbortSignal, number>();
  const initial = sample().then(stamp => {
    if (current()) anchor = stamp;
    return anchor;
  });
  async function afterForeground(
    ownsRequest: () => boolean,
    signal: AbortSignal,
  ) {
    if (signal.aborted || !ownsRequest() || !current()) return false;
    let cancel!: () => void;
    const cancelled = new Promise<undefined>(resolve => {
      cancel = () => resolve(undefined);
    });
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    try {
      const exact = () => !signal.aborted && ownsRequest() && current();
      const resume = async () => {
        try {
          if (resumeReady && (await resumeReady(signal, exact)) !== true)
            return undefined;
          if (exact()) return sample();
        } catch {
          // A rejected readiness request never authorizes the native stamp.
        }
      };
      const resumed = await Promise.race([resume(), cancelled]);
      if (!resumed || !exact()) return false;
      const captured = await Promise.race([initial, cancelled]);
      if (!captured || !exact()) return false;
      if (resumed.lock !== captured.lock || resumed.window !== captured.window)
        return false;
      const previous = activeByRequest.get(signal);
      if (previous !== undefined)
        return resumed.active === previous && previous === acceptedActive;
      if (resumed.active <= Math.max(captured.active, acceptedActive))
        return false;
      activeByRequest.set(signal, resumed.active);
      acceptedActive = resumed.active;
      return true;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
  return Object.assign(
    async () => {
      if (!anchor || !current()) return false;
      const resumed = await sample();
      return (
        current() &&
        !!resumed &&
        resumed.lock === anchor.lock &&
        resumed.window === anchor.window &&
        resumed.active >= anchor.active
      );
    },
    { afterForeground },
  );
}
