import { beginAggregateSyncStatus } from './aggregateSyncStatusOrder';
import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import { reportHealthSyncTiming } from './syncTimingDiagnostic';
import {
  bindHealthKitSyncResultProgress,
  createHealthKitSyncProgressPublisher,
  type HealthKitSyncProgressPublisher,
} from './syncProgress';
import {
  healthKitAutoSyncFeatures,
  saveHealthKitAutoSyncStatus,
  type HealthKitAutoSyncFeature,
} from './autoSyncCheckpoint';
import type {
  HealthKitAutoSyncDemand,
  RunHealthKitAutoSyncOptions,
} from './autoSyncFeature';
import { runAutoSyncPass, summarizeAutoSyncPasses } from './autoSyncPass';
import type { AutoSyncOutcome } from './autoSyncPass';
import {
  foldManualWorkoutReplay,
  manualWorkoutHistoryReplayDue,
} from './workoutHistoryReplayWindow';

export type { RunHealthKitAutoSyncOptions } from './autoSyncFeature';
export type HealthKitAutoSyncStatus = 'skipped' | 'complete' | 'retryable';

export interface HealthKitAutoSyncResult {
  readonly status: HealthKitAutoSyncStatus;
  readonly attemptedFeatures: readonly HealthKitAutoSyncFeature[];
}

/** One in-flight run per repository. Later requests join it and add only the
 * work its remaining categories will not do; that work runs as a follow-up pass. */
interface ActiveRun {
  readonly publish: HealthKitSyncProgressPublisher;
  settleStatus: ReturnType<typeof beginAggregateSyncStatus>;
  promise: Promise<HealthKitAutoSyncResult>;
  /** Categories the current pass covers; a follow-up pass may cover fewer. */
  scope: readonly HealthKitAutoSyncFeature[];
  /** Categories whose turn in the current pass has already begun. */
  reached: Set<HealthKitAutoSyncFeature>;
  demand: HealthKitAutoSyncDemand;
  workoutReplayHandled?: boolean;
  /** The one window decision shared by manual taps that join after workouts. */
  lateManualReplay?: Promise<HealthKitAutoSyncResult>;
  followUp: {
    features: Set<HealthKitAutoSyncFeature>;
    demand: HealthKitAutoSyncDemand;
  } | null;
}

const activeRuns = new WeakMap<object, ActiveRun>();

/** Coalesces duplicate launch refreshes while preserving each category's cursor. */
export function runHealthKitAutoSync(
  options: RunHealthKitAutoSyncOptions,
): Promise<HealthKitAutoSyncResult> {
  return joinOrStart(options, false);
}

/** A saved selection may have changed categories the running pass already
 * read, so it queues one full follow-up pass after that run. */
export function refreshHealthKitAutoSyncSelection(
  options: RunHealthKitAutoSyncOptions,
): Promise<HealthKitAutoSyncResult> {
  return joinOrStart(options, true);
}

/** Only an explicit manual refresh may replay the already-requested workout
 * type, and only once per manual replay window (see workoutHistoryReplayWindow).
 * It joins an ordinary refresh instead of waiting for it and traversing again. */
export function runPreviouslyRequestedHealthKit(
  options: RunHealthKitAutoSyncOptions,
  mode: 'automatic' | 'manual',
) {
  return mode === 'manual'
    ? joinOrStart({ ...options, manualWorkoutHistoryReplay: true }, false)
    : runHealthKitAutoSync(options);
}

function demandOf(
  options: RunHealthKitAutoSyncOptions,
): HealthKitAutoSyncDemand {
  return {
    replayWorkouts: options.replayWorkoutHistoryAfterReview === true,
    refreshDoseHistory: options.refreshMedicationDoseHistory === true,
    replayWorkoutsIfDue: options.manualWorkoutHistoryReplay === true,
  };
}

function joinOrStart(
  options: RunHealthKitAutoSyncOptions,
  selectionChanged: boolean,
): Promise<HealthKitAutoSyncResult> {
  const active = activeRuns.get(options.repository);
  if (!active) return start(options);

  // An authorized selection refresh queues a whole new pass. Ordinary
  // coalescing adds no new attempt and keeps the current receipt order.
  if (selectionChanged)
    active.settleStatus = beginAggregateSyncStatus(options.repository);
  const demand = demandOf(options);
  const decideManualReplayLater = foldManualWorkoutReplay(active, demand);
  const later = new Set<HealthKitAutoSyncFeature>(
    selectionChanged ? healthKitAutoSyncFeatures : [],
  );
  const lateDemand = { replayWorkouts: false, refreshDoseHistory: false };
  const apply = (
    flag: 'replayWorkouts' | 'refreshDoseHistory',
    feature: HealthKitAutoSyncFeature,
  ) => {
    if (!demand[flag]) return;
    if (
      later.has(feature) ||
      active.reached.has(feature) ||
      !active.scope.includes(feature)
    ) {
      later.add(feature);
      lateDemand[flag] = true;
    } else {
      // The category has not been read in this pass yet; read it with this demand.
      active.demand[flag] = true;
    }
  };
  apply('replayWorkouts', 'workouts');
  apply('refreshDoseHistory', 'medications');
  if (later.size > 0) {
    const followUp = (active.followUp ??= {
      features: new Set(),
      demand: { replayWorkouts: false, refreshDoseHistory: false },
    });
    later.forEach(feature => followUp.features.add(feature));
    followUp.demand.replayWorkouts ||= lateDemand.replayWorkouts;
    followUp.demand.refreshDoseHistory ||= lateDemand.refreshDoseHistory;
    active.publish({ type: 'followUpQueued' });
  }
  const joinedAt = Date.now();
  active.promise.then(
    () =>
      reportHealthSyncTiming({
        kind: 'joinedWait',
        waitMs: Date.now() - joinedAt,
      }),
    () => undefined,
  );
  if (!decideManualReplayLater) return active.promise;
  return (active.lateManualReplay ??= queueDueManualReplay(active, options));
}

/** Workouts were already read incrementally in this run. Every manual tap that
 * joins now shares one window decision, so the run queues at most one replay
 * pass. That pass re-reads the marker before replaying, so a stale decision
 * cannot replay twice within the window. */
async function queueDueManualReplay(
  active: ActiveRun,
  options: RunHealthKitAutoSyncOptions,
): Promise<HealthKitAutoSyncResult> {
  if (!(await manualWorkoutHistoryReplayDue(options.repository, options.now())))
    return active.promise;
  // The run settled meanwhile; join or start a run that decides at its own turn.
  if (activeRuns.get(options.repository) !== active)
    return joinOrStart(options, false);
  const followUp = (active.followUp ??= {
    features: new Set(),
    demand: { replayWorkouts: false, refreshDoseHistory: false },
  });
  followUp.features.add('workouts');
  followUp.demand.replayWorkoutsIfDue = true;
  active.publish({ type: 'followUpQueued' });
  return active.promise;
}

function start(
  options: RunHealthKitAutoSyncOptions,
): Promise<HealthKitAutoSyncResult> {
  const run: ActiveRun = {
    publish: createHealthKitSyncProgressPublisher(options.progressOwnerCurrent),
    settleStatus: beginAggregateSyncStatus(options.repository),
    promise: Promise.resolve({ status: 'skipped', attemptedFeatures: [] }),
    scope: healthKitAutoSyncFeatures,
    reached: new Set(),
    demand: demandOf(options),
    followUp: null,
  };
  activeRuns.set(options.repository, run);
  run.publish({ type: 'runStarted' });
  run.promise = runPasses(run, options);
  return run.promise;
}

async function runPasses(
  run: ActiveRun,
  options: RunHealthKitAutoSyncOptions,
): Promise<HealthKitAutoSyncResult> {
  const outcomes = new Map<HealthKitAutoSyncFeature, AutoSyncOutcome>();
  let followUp = false;
  let result: HealthKitAutoSyncResult;
  try {
    for (;;) {
      await runAutoSyncPass(run, options, run.scope, followUp, outcomes);
      const next = run.followUp;
      if (!next) break;
      run.followUp = null;
      run.reached = new Set();
      run.demand = next.demand;
      run.scope = healthKitAutoSyncFeatures.filter(f => next.features.has(f));
      followUp = true;
    }
    result = summarizeAutoSyncPasses(outcomes);
  } catch {
    result = { status: 'retryable', attemptedFeatures: [] };
  }
  // Close synchronously so a request arriving from here on starts a new run.
  if (activeRuns.get(options.repository) === run) {
    activeRuns.delete(options.repository);
  }
  const settled = await saveStatus(result, options, run.settleStatus);
  // Publish only if no later shared progress owner took over while this write settled.
  bindHealthKitSyncResultProgress(settled, run.publish);
  run.publish({ type: 'runSettled', status: settled.status });
  return settled;
}

async function saveStatus(
  result: HealthKitAutoSyncResult,
  options: RunHealthKitAutoSyncOptions,
  settleStatus: ActiveRun['settleStatus'],
): Promise<HealthKitAutoSyncResult> {
  if (result.status === 'skipped') return result;
  try {
    // Settings can recover from the most recent status without exposing health rows or grant state.
    await saveHealthKitAutoSyncStatus(
      options.repository,
      result.status,
      options.now,
      undefined,
      settleStatus,
    );
  } catch {
    reportHealthImportDiagnostic('status_write_failed');
    return { status: 'retryable', attemptedFeatures: result.attemptedFeatures };
  }
  return result;
}
