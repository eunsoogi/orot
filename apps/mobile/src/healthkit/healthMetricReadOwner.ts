/** Owns a single health-metric presentation read, independently of peer metrics.
 * App visibility is not a scope change; adapters may prove a live protected
 * source when dispatching. Scope replacement or disposal cancels only this read. */
export function createHealthMetricReadOwner() {
  let active: AbortController | undefined;
  let disposed = false;
  function retire() {
    const previous = active;
    active = undefined;
    previous?.abort();
  }
  return {
    begin(scopeCurrent: () => boolean = () => true) {
      retire();
      const controller = new AbortController();
      if (disposed) controller.abort();
      else active = controller;
      const current = () =>
        !disposed &&
        active === controller &&
        !controller.signal.aborted &&
        scopeCurrent();
      return {
        controller,
        current,
      };
    },
    retire,
    dispose() {
      disposed = true;
      retire();
    },
  };
}

/** A retry may use only the original still-current read. */
export function singleHealthMetricRetry<T>(
  current: () => boolean,
  prove: () => boolean,
  retry: () => T,
) {
  let claimed = false;
  return {
    available: () => !claimed && current(),
    run(): T | undefined {
      if (claimed || !current() || !prove() || claimed || !current()) return;
      claimed = true;
      return retry();
    },
  };
}

/** Only typed native transient outcomes may offer a source-scoped Retry. */
export function isRetryableHealthMetricRead(reason: unknown): boolean {
  return reason === 'busy' || reason === 'timeout';
}

/** Shared UI policy. Data projections remain owned by their source adapter. */
export type HealthMetricReadState<T, Retry = () => void> =
  | { status: 'reading' }
  | { status: 'refreshing'; value: T }
  | { status: 'ready'; value: T }
  | { status: 'refresh-failed'; value: T; retry?: Retry }
  | { status: 'empty' }
  | { status: 'unavailable'; retry?: Retry };

/** Drop stale authority without blanking a rendered value. */
export function retireHealthMetricRetry<T>(
  state: HealthMetricReadState<T>,
): HealthMetricReadState<T> {
  if (state.status === 'refresh-failed' && state.retry)
    return { status: 'refresh-failed', value: state.value };
  return state.status === 'unavailable' && state.retry
    ? { status: 'unavailable' }
    : state;
}

export function refreshHealthMetricRead<T>(
  state: HealthMetricReadState<T>,
): HealthMetricReadState<T> {
  return state.status === 'ready' ||
    state.status === 'refreshing' ||
    state.status === 'refresh-failed'
    ? { status: 'refreshing', value: state.value }
    : { status: 'reading' };
}

export function retireHealthMetricRead<T>(
  state: HealthMetricReadState<T>,
  retainVisible: boolean,
): HealthMetricReadState<T> {
  if (
    retainVisible &&
    (state.status === 'ready' ||
      state.status === 'refreshing' ||
      state.status === 'refresh-failed')
  )
    return { status: 'ready', value: state.value };
  return { status: 'unavailable' };
}

export function settleHealthMetricRefresh<T>(
  state: HealthMetricReadState<T>,
  next: HealthMetricReadState<T>,
  sameOwner: boolean,
): HealthMetricReadState<T> {
  return sameOwner &&
    state.status === 'refreshing' &&
    next.status === 'unavailable'
    ? { status: 'refresh-failed', value: state.value, retry: next.retry }
    : next;
}
