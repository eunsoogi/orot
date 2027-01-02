import { subscribeToAppStateChanges } from './appForeground';
import { watchJavaScriptThread } from './coldOverviewThreadWatch';
import { javaScriptStartedAt } from './javaScriptStart';
import { readProviderDiagnosticsBridge } from '../providers/diagnostics';
import { AppState } from 'react-native';
import type {
  ColdOverviewLane as Lane,
  ColdOverviewOutcome as Outcome,
  ColdOverviewReceipt,
  ColdOverviewStage as Stage,
} from './coldOverviewTraceNames';

type Sink = (receipt: ColdOverviewReceipt) => void;

let sink: Sink | undefined;
let testSink: Sink | undefined;
let closed = false;
let revealed = false;
let deferredPlans = new WeakSet<object>();
let deferredResults = new WeakMap<object, number>();
let hasDeferredPlan = false;
let bridgeRead = false;
let awaitFirstDisplay: (() => Promise<unknown>) | undefined;
let stopPhaseObservation: (() => void) | undefined;
let answer: Promise<void> | undefined;
let attempt = 0;
let origin: number | undefined;
let clock = () => performance.now();

function getSink() {
  if (closed) return;
  if (testSink) return testSink;
  if (!bridgeRead) {
    try {
      const native = readProviderDiagnosticsBridge('coldOverview');
      if (!native) return;
      bridgeRead = true;
      let wasActive = AppState.currentState === 'active';
      const phase = subscribeToAppStateChanges(value => {
        if (value === 'active') wasActive = true;
        // Do not include same-process foreground return in the startup file.
        else if (wasActive && value === 'background')
          finishColdOverview('discarded');
      });
      stopPhaseObservation = () => phase.remove();
      // The record counts from the first line of the bundle, not the first mark.
      origin = javaScriptStartedAt;
      awaitFirstDisplay = () => native.awaitFirstDisplay!();
      sink = receipt =>
        native.report('cold_overview', receipt.lane, JSON.stringify(receipt));
      watchJavaScriptThread(
        (from, to) => {
          const id = ++attempt;
          emit(sink!, 'entry', 'blocked', 'started', id, from);
          emit(sink!, 'entry', 'blocked', 'completed', id, to);
        },
        () => !closed && !revealed,
      );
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
  at?: number,
) {
  if (closed || (revealed && lane !== 'deferredSteps')) return;
  try {
    // A process-local receipt contains no source, statement, value, or path.
    const now = at ?? clock();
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

/** The splash is gone. Once its frame is on the screen, answer through this
 * thread: native reads from the reply how soon a touch would be answered.
 * The answer may follow the end of the trace, so it does not use `emit`. */
function answerFirstDisplay() {
  const write = getSink();
  const wait = awaitFirstDisplay;
  if (!write || testSink || !wait) return;
  awaitFirstDisplay = undefined;
  // A failed observation must not reach the revealed scene.
  answer = Promise.resolve()
    .then(wait)
    .then(() =>
      write({
        lane: 'entry',
        stage: 'answer',
        outcome: 'ready',
        attempt: 0,
        elapsedMs:
          Math.round((clock() - (origin ?? javaScriptStartedAt)) * 100) / 100,
      }),
    )
    .catch(() => {});
}

/** Ends when a touch could be answered, or at once in a start without a trace. */
export const firstDisplayAnswered = () => answer ?? Promise.resolve();

/** The ceiling removed the splash before the stored values were in place. */
export function expireColdOverviewSplash() {
  if (closed || revealed) return;
  markColdOverview('entry', 'reveal', 'expired');
  answerFirstDisplay();
}

/** A stock initial scene can reveal only once; route/foreground returns are outside this trace. */
export function finishColdOverview(
  outcome: 'completed' | 'bypassed' | 'discarded',
) {
  if (!revealed && !closed) {
    markColdOverview('entry', 'reveal', outcome);
    if (outcome === 'completed') answerFirstDisplay();
  }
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
