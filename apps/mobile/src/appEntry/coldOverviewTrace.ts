import { AppState, NativeModules } from 'react-native';

type Lane =
  | 'entry'
  | 'database'
  | 'ordinary'
  | 'recentChanges'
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
  if (closed) return;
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

export function beginColdOverviewSpan(lane: Lane, stage: Stage) {
  const write = getSink();
  if (!write) return;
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
  markColdOverview('entry', 'reveal', outcome);
  if (getSink()) closed = true;
  try {
    stopPhaseObservation?.();
  } catch {
    // Diagnostic listener cleanup must not affect the revealed scene.
  } finally {
    stopPhaseObservation = undefined;
  }
}

export function observeColdOverviewForTest(write: Sink, now: () => number) {
  testSink = write;
  closed = false;
  attempt = 0;
  origin = undefined;
  clock = now;
  return () => {
    testSink = undefined;
    closed = false;
    origin = undefined;
    clock = () => performance.now();
  };
}
