/**
 * Content-free timing markers for the shared local database.
 *
 * Every database open, transaction, statement, writer wait and display-time
 * admission decision gets a numeric correlation ID. A statement inside a
 * transaction carries its transaction's ID as `parent`. Events carry only a
 * closed kind and phase plus a monotonic millisecond timestamp: no SQL text,
 * bindings, row values, identifiers or error messages ever reach an observer.
 *
 * Nothing is recorded unless an observer is attached, so the shipping path
 * does no extra work by default. Observers cannot change database behavior:
 * their exceptions are swallowed.
 */
export type DatabaseTraceKind =
  /** A database or read-only reader connection being opened or closed. */
  | 'open'
  /** One scheduled transaction on the shared connection. */
  | 'transaction'
  /** One SELECT-class statement. */
  | 'read'
  /** One statement that can change the database. */
  | 'write'
  /** A reader waiting for in-flight writers to settle. */
  | 'wait'
  /** A display-time admission epoch requested by a screen read. */
  | 'display_admission';

export type DatabaseTracePhase =
  /** Submitted; waiting for the connection or the writer ahead of it. */
  | 'queued'
  /** Admitted; SQL or the transaction callback is running. */
  | 'started'
  /** Finished successfully. */
  | 'settled'
  /** Finished with a genuine failure. */
  | 'failed'
  /** Display admission refused because a writer was pending or dirty. */
  | 'refused'
  /** A granted display admission was retired by a later write. */
  | 'retired';

export type DatabaseTraceEvent = Readonly<{
  id: number;
  parent?: number;
  kind: DatabaseTraceKind;
  phase: DatabaseTracePhase;
  at: number;
}>;

type Observer = (event: DatabaseTraceEvent) => void;

const observers = new Set<Observer>();
let nextId = 0;

type ScopedReadTrace = (
  phase: 'queued' | 'started' | 'settled' | 'failed',
) => void;
let nextSynchronousRead: ScopedReadTrace | undefined;

/** The guarded facade schedules execute synchronously. Claim only its first
 * read, not another queued read after this call or after native settlement. */
export function traceSynchronousDatabaseRead<T>(
  work: () => T,
  trace: ScopedReadTrace,
): T {
  const previous = nextSynchronousRead;
  nextSynchronousRead = trace;
  try {
    return work();
  } finally {
    nextSynchronousRead = previous;
  }
}

function reportScopedRead(
  trace: ScopedReadTrace,
  phase: Parameters<ScopedReadTrace>[0],
) {
  try {
    trace(phase);
  } catch {
    // Diagnostics may not affect the accompanying database operation.
  }
}

/** Attach an in-process observer; returns its detach function. */
export function observeDatabaseContention(observer: Observer): () => void {
  observers.add(observer);
  return () => {
    observers.delete(observer);
  };
}

export function databaseTraceActive(): boolean {
  return observers.size > 0;
}

function emit(event: DatabaseTraceEvent) {
  for (const observer of observers) {
    try {
      observer(event);
    } catch {
      // A diagnostic observer cannot change SQL, ordering or outcomes.
    }
  }
}

export type DatabaseTraceSpan = (
  phase: Exclude<DatabaseTracePhase, 'queued'>,
) => void;

/** Start a correlated span in the `queued` phase. Returns undefined (and
 * allocates nothing) when no observer is attached. */
export function beginDatabaseTrace(
  kind: DatabaseTraceKind,
  parent?: number,
): (DatabaseTraceSpan & { readonly id: number }) | undefined {
  const scoped = kind === 'read' ? nextSynchronousRead : undefined;
  if (scoped) {
    nextSynchronousRead = undefined;
    reportScopedRead(scoped, 'queued');
  }
  if (!observers.size && !scoped) return undefined;
  const id = ++nextId;
  const base = parent === undefined ? { id, kind } : { id, parent, kind };
  const hasObservers = observers.size > 0;
  if (hasObservers) emit({ ...base, phase: 'queued', at: performance.now() });
  return Object.assign(
    (phase: Exclude<DatabaseTracePhase, 'queued'>) => {
      if (
        scoped &&
        (phase === 'started' || phase === 'settled' || phase === 'failed')
      )
        reportScopedRead(scoped, phase);
      if (hasObservers && observers.size)
        emit({ ...base, phase, at: performance.now() });
    },
    { id },
  );
}

/** Trace one promise-returning unit whose admission is immediate. */
export async function traceDatabaseWork<T>(
  kind: DatabaseTraceKind,
  work: () => Promise<T>,
  parent?: number,
): Promise<T> {
  const span = beginDatabaseTrace(kind, parent);
  if (!span) return work();
  span('started');
  try {
    const value = await work();
    span('settled');
    return value;
  } catch (error) {
    span('failed');
    throw error;
  }
}

/** Record a single display admission decision without a duration. */
export function traceDisplayAdmission(phase: 'refused' | 'retired') {
  beginDatabaseTrace('display_admission')?.(phase);
}

export type DatabaseContentionSummary = Readonly<{
  /** Count of completed spans for each kind. */
  counts: Readonly<Record<DatabaseTraceKind, number>>;
  /** Time from submission to admission (connection or writer wait), ms. */
  admissionWaitMs: Readonly<Record<DatabaseTraceKind, number>>;
  /** Time from admission to settlement (query or callback time), ms. */
  runMs: Readonly<Record<DatabaseTraceKind, number>>;
  /** Display admissions refused because a writer was pending. */
  displayRefusals: number;
  /** Granted display admissions retired by a later write. */
  displayRetirements: number;
  failures: number;
}>;

const kinds: readonly DatabaseTraceKind[] = [
  'open',
  'transaction',
  'read',
  'write',
  'wait',
  'display_admission',
];

/** Reduce a recorded event list into totals that separate waiting from work. */
export function summarizeDatabaseContention(
  events: readonly DatabaseTraceEvent[],
): DatabaseContentionSummary {
  const zero = () =>
    Object.fromEntries(kinds.map(kind => [kind, 0])) as Record<
      DatabaseTraceKind,
      number
    >;
  const counts = zero();
  const admissionWaitMs = zero();
  const runMs = zero();
  const spans = new Map<number, { queued?: number; started?: number }>();
  let displayRefusals = 0;
  let displayRetirements = 0;
  let failures = 0;
  for (const event of events) {
    const span = spans.get(event.id) ?? {};
    spans.set(event.id, span);
    if (event.phase === 'queued') span.queued = event.at;
    else if (event.phase === 'started') {
      span.started = event.at;
      if (span.queued !== undefined)
        admissionWaitMs[event.kind] += event.at - span.queued;
    } else if (event.phase === 'refused') displayRefusals++;
    else if (event.phase === 'retired') displayRetirements++;
    else {
      counts[event.kind]++;
      if (event.phase === 'failed') failures++;
      const from = span.started ?? span.queued;
      if (from !== undefined) runMs[event.kind] += event.at - from;
    }
  }
  const round = (values: Record<DatabaseTraceKind, number>) =>
    Object.fromEntries(
      kinds.map(kind => [kind, Math.round(values[kind] * 10) / 10]),
    ) as Record<DatabaseTraceKind, number>;
  return {
    counts,
    admissionWaitMs: round(admissionWaitMs),
    runMs: round(runMs),
    displayRefusals,
    displayRetirements,
    failures,
  };
}
