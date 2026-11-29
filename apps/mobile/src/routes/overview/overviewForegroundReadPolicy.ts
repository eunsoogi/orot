const recheckDelays = [100, 300] as const;

/** An inconclusive receipt can be followed by at most two brief rechecks.
 * A fresh exact active native proof is required before requesting any read. */
export function recoverOverviewForegroundProtection(input: {
  current: () => boolean;
  confirm: () => Promise<boolean | null | undefined> | undefined;
  retry: () => void;
  reportUnavailable: () => void;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const current = () => !stopped && input.current();
  async function check(attempt: number) {
    if (!current()) return;
    let positive = false;
    try {
      positive = (await input.confirm()) === true;
    } catch {
      // A failed native probe is not permission to read.
    }
    if (!current()) return;
    if (positive) input.retry();
    else {
      const delay = recheckDelays[attempt];
      if (delay === undefined) input.reportUnavailable();
      else timer = setTimeout(() => launch(attempt + 1), delay);
    }
  }
  const launch = (attempt: number) => check(attempt).catch(() => undefined);
  launch(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** A new local calendar day is an actual visible period change, not a resume. */
export function armOverviewMetricDayBoundary(retry: () => void) {
  const now = new Date();
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  const timer = setTimeout(retry, Math.max(1, +midnight - +now));
  return () => clearTimeout(timer);
}

/** An ordinary second app switch cancels only the active probe, not its
 * unpublished demand. The same owner must reprove on each later return. */
export function createOverviewForegroundRecovery() {
  let demand:
    Parameters<typeof recoverOverviewForegroundProtection>[0] | undefined;
  let cancel: (() => void) | undefined;
  const pause = () => {
    cancel?.();
    cancel = undefined;
  };
  const clear = () => {
    pause();
    demand = undefined;
  };
  const resume = () => {
    const owner = demand;
    if (!owner?.current()) {
      clear();
      return false;
    }
    cancel ??= recoverOverviewForegroundProtection({
      ...owner,
      retry() {
        clear();
        owner.retry();
      },
      reportUnavailable() {
        clear();
        owner.reportUnavailable();
      },
    });
    return true;
  };
  return {
    pause,
    clear,
    resume,
    request(owner: NonNullable<typeof demand>) {
      clear();
      demand = owner;
      resume();
    },
  };
}
