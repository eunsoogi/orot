import { AppState, NativeModules } from 'react-native';

type Lane =
  | 'entry'
  | 'database'
  | 'ordinary'
  | 'recentChanges'
  | 'deferredSteps'
  | 'visitQuestions'
  | 'nextVisit'
  | 'workoutHeart'
  | 'savedReports'
  | 'healthSummary'
  | 'possibility';
type Stage =
  | 'owner'
  | 'foreground'
  | 'key'
  | 'protection'
  | 'writer'
  | 'admission'
  | 'read'
  | 'projection'
  | 'pointerCatalogQueue'
  | 'pointerCatalogExecute'
  | 'pointerSessionQueue'
  | 'pointerSessionExecute'
  | 'publication'
  | 'commit'
  | 'reveal';
type Outcome =
  | 'started'
  | 'completed'
  | 'failed'
  | 'discarded'
  | 'unavailable'
  | 'ready'
  | 'verified-empty'
  | 'bypassed';
type Receipt = Readonly<{
  lane: Lane;
  stage: Stage;
  outcome: Outcome;
  attempt: number;
  elapsedMs: number;
}>;
type Sink = (receipt: Receipt) => void;

let sink: Sink | undefined;
let testSink: Sink | undefined;
let closed = false;
let revealed = false;
let deferredPlans = new WeakSet<object>();
let deferredResults = new WeakMap<object, number>();
let hasDeferredPlan = false;
let preferenceRead = false;
let stopPhaseObservation: (() => void) | undefined;
let attempt = 0;
let origin: number | undefined;
let clock = () => performance.now();

function getSink() {
  if (closed) return;
  if (testSink) return testSink;
  if (!preferenceRead) {
    preferenceRead = true;
    try {
      const manager = NativeModules.SettingsManager;
      const settings = manager?.settings ?? manager?.getConstants?.().settings;
      const native = NativeModules.OrotProviderDiagnostics;
      if (settings?.OROT_COLD_OVERVIEW_TRACE !== 'enabled' || !native?.report)
        return;
      let wasActive = AppState.currentState === 'active';
      const phase = AppState.addEventListener('change', value => {
        if (value === 'active') wasActive = true;
        // Do not include same-process foreground return in the startup file.
        else if (wasActive && value === 'background')
          finishColdOverview('discarded');
      });
      stopPhaseObservation = () => phase.remove();
      sink = receipt =>
        native.report('cold_overview', receipt.lane, JSON.stringify(receipt));
    } catch {
      return;
    }
  }
  return sink;
}

function emit(
  write: Sink,
  lane: Lane,
  stage: Stage,
  outcome: Outcome,
  id: number,
) {
  if (closed || (revealed && lane !== 'deferredSteps')) return;
  try {
    // A process-local receipt contains no source, statement, value, or path.
    const now = clock();
    origin ??= now;
    write({
      lane,
      stage,
      outcome,
      attempt: id,
      elapsedMs: Math.round((now - origin) * 100) / 100,
    });
  } catch {
    // Observing a read must not alter the read or its ownership.
  }
}

export function coldOverviewTraceIsOpen() {
  return Boolean(!revealed && getSink());
}

export function beginColdOverviewSpan(lane: Lane, stage: Stage) {
  const write = getSink();
  if (!write || revealed) return;
  const id = ++attempt;
  emit(write, lane, stage, 'started', id);
  return Object.assign(
    (outcome: Exclude<Outcome, 'started'>) =>
      emit(write, lane, stage, outcome, id),
    { id },
  );
}

export function observeColdOverview<T>(
  lane: Lane,
  stage: Stage,
  work: (attempt?: number) => Promise<T>,
  classify?: (value: T) => Exclude<Outcome, 'started'>,
): Promise<T> {
  const finish = beginColdOverviewSpan(lane, stage);
  if (!finish) return work();
  let result: Promise<T>;
  try {
    result = work(finish.id);
  } catch (error) {
    finish('failed');
    throw error;
  }
  return result.then(
    value => {
      finish(classify?.(value) ?? 'completed');
      return value;
    },
    error => {
      finish('failed');
      throw error;
    },
  );
}

export function markColdOverview(
  lane: Lane,
  stage: Stage,
  outcome: Outcome,
  traceAttempt = 0,
) {
  const write = getSink();
  if (write) emit(write, lane, stage, outcome, traceAttempt);
}

/** A stock initial scene can reveal only once; route/foreground returns are outside this trace. */
export function finishColdOverview(
  outcome: 'completed' | 'bypassed' | 'discarded',
) {
  if (!revealed) markColdOverview('entry', 'reveal', outcome);
  if (outcome === 'completed' && revealed) return;
  if (outcome === 'completed' && hasDeferredPlan) {
    revealed = true;
    return;
  }
  if (getSink()) closed = true;
  try {
    stopPhaseObservation?.();
  } catch {
    // Diagnostic listener cleanup must not affect the revealed scene.
  } finally {
    stopPhaseObservation = undefined;
  }
}

/** Only the exact plan published by a traced initial chart may outlive reveal. */
export function armColdOverviewSteps(plan: object) {
  if (closed || revealed || hasDeferredPlan || !getSink()) return;
  deferredPlans.add(plan);
  hasDeferredPlan = true;
}

export function beginColdOverviewSteps(plan: object) {
  if (!deferredPlans.delete(plan)) return;
  const write = getSink();
  if (!write) return;
  const id = ++attempt;
  const mark = (stage: Stage, outcome: Outcome) =>
    emit(write, 'deferredSteps', stage, outcome, id);
  return {
    mark,
    published(metric: object | undefined) {
      if (metric) deferredResults.set(metric, id);
      mark('publication', 'completed');
    },
  };
}

/** Compare the exact projected object that actually reached the comparison row. */
export function markColdOverviewStepComparison(metric: object) {
  const id = deferredResults.get(metric);
  const write = getSink();
  if (write && id !== undefined) {
    deferredResults.delete(metric);
    // Recent Changes is the committing surface for this deferred lane.
    emit(write, 'deferredSteps', 'commit', 'ready', id);
  }
}

export function observeColdOverviewForTest(write: Sink, now: () => number) {
  testSink = write;
  closed = false;
  attempt = 0;
  revealed = false;
  hasDeferredPlan = false;
  deferredPlans = new WeakSet();
  deferredResults = new WeakMap();
  origin = undefined;
  clock = now;
  return () => {
    testSink = undefined;
    revealed = false;
    hasDeferredPlan = false;
    closed = false;
    origin = undefined;
    clock = () => performance.now();
  };
}
