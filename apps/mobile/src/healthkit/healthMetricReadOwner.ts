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

/** Actual lock drops in-flight authority but never blanks a settled chart. */
export function retireHealthMetricOnProtectionLoss<T>(
  state: HealthMetricReadState<T>,
): HealthMetricReadState<T> {
  return state.status === 'reading' || state.status === 'refreshing'
    ? retireHealthMetricRead(state, true)
    : retireHealthMetricRetry(state);
}

/** Own already-admitted SQL across protection-driven effect revisions. */
export function createHealthMetricTransportDrain() {
  const reads = new Set<{
    pending: Promise<unknown>;
    current: () => boolean;
    interrupted: boolean;
  }>();
  return {
    observe(pending: Promise<unknown>, current: () => boolean) {
      const entry = { pending, current, interrupted: false };
      reads.add(entry);
      const settle = () => reads.delete(entry);
      pending.then(settle, settle);
    },
    interrupt() {
      for (const entry of reads) entry.interrupted = true;
    },
    pending() {
      const held = [...reads].filter(
        entry => entry.interrupted && entry.current(),
      );
      return held.length
        ? Promise.all(held.map(entry => entry.pending))
        : undefined;
    },
  };
}
/** Only an interrupted ordinary first pass can be resumed on real unlock.
 * Retry grants are owned and consumed by their original request, not this lane.
 * Drain already-issued SQL before rerunning an unfinished current scope. */
export function createHealthMetricProtectionContinuity(
  locked: { current: boolean },
  read: () => Promise<void>,
  transports = createHealthMetricTransportDrain(),
) {
  let ticket: object | undefined;
  let availableWitness: object = {};
  let openedWith: object | undefined;
  let resume = false;
  let disposed = false;

  const unfinished = (shown: HealthMetricReadState<unknown> | undefined) =>
    shown?.status !== 'ready' &&
    shown?.status !== 'empty' &&
    shown?.status !== 'refreshing' &&
    shown?.status !== 'refresh-failed';

  function request() {
    if (disposed) return;
    resume = locked.current;
    if (resume) return;
    const after = transports.pending();
    const current = (ticket = {});
    const start = async () => {
      if (after) await after;
      if (ticket !== current || locked.current || disposed) return;
      openedWith = availableWitness;
      await read();
    };
    const settle = () => {
      if (ticket === current) ticket = undefined;
    };
    start().then(settle, settle);
  }
  return {
    request,
    observeTransport: transports.observe,
    cancelPending() {
      ticket = undefined;
      resume = false;
      transports.interrupt();
    },
    /** The first protected proof can find the gate already closed. A true
     * notification during that async proof may wake only this unfinished lane. */
    admissionClosed(shown?: HealthMetricReadState<unknown>) {
      if (ticket === undefined || disposed) return;
      transports.interrupt();
      if (!locked.current && openedWith !== availableWitness) {
        if (unfinished(shown)) request();
        return;
      }
      locked.current = true;
      resume = unfinished(shown);
      ticket = undefined;
    },
    protectionChanged(
      available: boolean,
      shown: HealthMetricReadState<unknown> | undefined,
    ) {
      if (available) availableWitness = {};
      if (available === !locked.current) return false;
      locked.current = !available;
      if (available) {
        if (resume) request();
        return false;
      }
      transports.interrupt();
      // A refresh interrupted while retaining actual displayed data does not
      // reread that settled display on unlock; later invalidation is separate.
      resume = ticket !== undefined && unfinished(shown);
      ticket = undefined;
      return true;
    },
    dispose() {
      disposed = true;
      ticket = undefined;
    },
  };
}

/** An explicit retry cannot queue behind an uncleared original SQL read;
 * a late completion cannot renew a spent, invisible, or retired grant. */
export function healthMetricRetryAfterTransport(
  prior: Promise<unknown>,
  current: () => boolean,
  visible: () => boolean,
  consume: () => void,
  retry: () => Promise<void>,
) {
  const offer = singleHealthMetricRetry(current, visible, async () => {
    consume();
    await prior;
    if (visible() && current()) await retry();
  });
  return () => {
    offer.run()?.catch(() => {});
  };
}
