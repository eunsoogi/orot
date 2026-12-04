import { useEffect, type RefObject } from 'react';
import { AppState } from 'react-native';

/** Unknown launch state is handled by the protected reader, not by the route. */
export function deferOverviewRead(deferred: RefObject<number | undefined>) {
  const covered =
    AppState.currentState === 'inactive' ||
    AppState.currentState === 'background';
  if (covered) deferred.current ??= 0;
  return covered;
}

const recheckDelays = [100, 300] as const;

/** An inconclusive receipt can be followed by two bounded protected reads.
 * No ordinary value is accepted without the chart reader’s own proof. */
export function recoverOverviewForegroundProtection(input: {
  current: () => boolean;
  confirm: (signal: AbortSignal) => Promise<boolean>;
  reject: () => void;
  accept: () => void;
  reportUnavailable: () => void;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const current = () => !controller.signal.aborted && input.current();
  async function check(attempt: number) {
    if (!current()) return;
    let positive = false;
    try {
      positive = (await input.confirm(controller.signal)) === true;
    } catch {
      // A failed native probe is not permission to read.
    }
    if (!current()) return;
    if (positive) input.accept();
    else {
      input.reject();
      const delay = recheckDelays[attempt];
      if (delay === undefined) input.reportUnavailable();
      else timer = setTimeout(() => launch(attempt + 1), delay);
    }
  }
  const launch = (attempt: number) => check(attempt).catch(() => undefined);
  launch(0);
  return () => {
    controller.abort();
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

/** Re-arm at each attempted read; calendar drift is not a foreground refresh. */
export function useOverviewMetricDayBoundary(
  focused: boolean,
  attempt: number,
  retry: () => void,
) {
  useEffect(
    () => (focused ? armOverviewMetricDayBoundary(retry) : undefined),
    [focused, attempt, retry],
  );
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
      accept() {
        clear();
        owner.accept();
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

/** Hold only the display offset and generation, never any protected data. */
export function captureOverviewForegroundOffset(
  position:
    | {
        capture: (yieldToNewTouch: boolean) => (current: () => boolean) => void;
      }
    | null
    | undefined,
  generation: number,
) {
  if (position) return { generation, restore: position.capture(true) };
}

/** Without a selected workout, the read tail only cleans up its resources.
 * AppState must not treat the already published chart as pending. */
export function settleChartWithoutWorkout(
  activeRead: RefObject<AbortController | undefined>,
  controller: AbortController,
  setHeart: (value: undefined) => void,
) {
  if (activeRead.current === controller) activeRead.current = undefined;
  setHeart(undefined);
}
