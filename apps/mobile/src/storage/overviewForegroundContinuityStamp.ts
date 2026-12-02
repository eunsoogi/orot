type Stamp = Readonly<{ lock: string; window: string; active: number }>;
type StampBridge = { overviewChartForegroundStamp?: () => Promise<unknown> };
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
      const pair = await Promise.race([
        Promise.all([initial, sample()]),
        cancelled,
      ]);
      if (!pair || signal.aborted || !ownsRequest() || !current()) return false;
      const [captured, resumed] = pair;
      return (
        !!captured &&
        !!resumed &&
        resumed.lock === captured.lock &&
        resumed.window === captured.window &&
        resumed.active > captured.active
      );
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
