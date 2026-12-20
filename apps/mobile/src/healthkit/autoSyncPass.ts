import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import type { HealthKitSyncProgressPublisher } from './syncProgress';
import {
  healthKitAutoSyncCheckpointKey,
  healthKitAutoSyncFeatures,
  type HealthKitAutoSyncFeature,
} from './autoSyncCheckpoint';
import {
  runHealthKitAutoSyncFeature,
  type HealthKitAutoSyncDemand,
  type RunHealthKitAutoSyncOptions,
} from './autoSyncFeature';
import {
  autoSyncFeatureAdmission,
  AutoSyncFeatureExcluded,
} from './autoSyncFeatureAdmission';
import { autoSyncSelectionRevision } from './autoSyncSelectionRevision';
import type { HealthKitAutoSyncResult } from './autoSync';
import {
  manualWorkoutHistoryReplayDue,
  recordWorkoutHistoryReplay,
} from './workoutHistoryReplayWindow';

type FeatureSettlement =
  Awaited<ReturnType<typeof runHealthKitAutoSyncFeature>> | 'indeterminate';

export type AutoSyncOutcome = {
  readonly attempted: boolean;
  readonly retryable: boolean;
  readonly state: FeatureSettlement;
};

/** The part of the in-flight run that joined requests may change mid-pass. */
export interface AutoSyncPassState {
  readonly publish: HealthKitSyncProgressPublisher;
  /** Categories whose turn in the current pass has already begun. */
  readonly reached: Set<HealthKitAutoSyncFeature>;
  readonly demand: HealthKitAutoSyncDemand;
  /** Set when a pass of this run reached workouts with a replay or a manual
   * replay request. A manual tap joining later is already answered by it. */
  workoutReplayHandled?: boolean;
}

/** Reads the selection once, then each requested category in order, publishing
 * one start and one settle event per category. A category's latest pass wins. */
export async function runAutoSyncPass(
  run: AutoSyncPassState,
  options: RunHealthKitAutoSyncOptions,
  scope: readonly HealthKitAutoSyncFeature[],
  followUp: boolean,
  outcomes: Map<HealthKitAutoSyncFeature, AutoSyncOutcome>,
): Promise<void> {
  const revision = autoSyncSelectionRevision(options.repository);
  // A read that overlaps an already active write must be confirmed even when
  // the writer's stamp has not advanced by the time the batch returns.
  const stamp = revision?.pending.size ? {} : revision?.stamp;
  const requests = await Promise.all(
    scope.map(feature =>
      options.repository
        .getSyncCheckpoint(healthKitAutoSyncCheckpointKey(feature))
        .then(
          checkpoint => {
            if (checkpoint?.value === 'requested')
              return { kind: 'requested' as const, checkpoint };
            if (checkpoint?.value === 'disabled')
              return { kind: 'disabled' as const };
            // Absence without any prior outcome is the ordinary no-opt-in
            // case. Lost proof for this run, or a malformed row, is unknown.
            return {
              kind:
                checkpoint || outcomes.has(feature)
                  ? ('unconfirmed' as const)
                  : ('absent' as const),
            };
          },
          () => ({ kind: 'unconfirmed' as const }),
        ),
    ),
  );
  run.publish({
    type: 'passStarted',
    // An unconfirmed marker is a retryable unit, never a success or opt-out.
    features: scope.filter((feature, index) => {
      const kind = requests[index]?.kind;
      return (
        kind === 'requested' ||
        (kind === 'unconfirmed' && !outcomes.has(feature))
      );
    }),
    followUp,
  });

  for (const [index, feature] of scope.entries()) {
    run.reached.add(feature);
    const demand = { ...run.demand };
    const request = requests[index];
    if (request?.kind !== 'requested') {
      if (request?.kind === 'absent') continue;
      if (request?.kind === 'disabled') {
        outcomes.delete(feature);
        if (followUp) run.publish({ type: 'featureExcluded', feature });
        continue;
      }
      reportHealthImportDiagnostic('import_failed');
      // Unknown selection cannot erase an earlier witnessed outcome in this run.
      const state = outcomes.get(feature)?.state ?? 'indeterminate';
      outcomes.set(feature, { attempted: false, retryable: true, state });
      run.publish({
        type: 'featureSettled',
        feature,
        outcome: state,
      });
      continue;
    }
    const replayRequested =
      feature === 'workouts' &&
      (demand.replayWorkouts || demand.replayWorkoutsIfDue === true);
    // Set synchronously so a manual tap joining during this read is not queued again.
    if (replayRequested) run.workoutReplayHandled = true;
    const admission = autoSyncFeatureAdmission(
      options,
      feature,
      request.checkpoint.updatedAt,
      stamp,
    );
    let outcome: Awaited<ReturnType<typeof runHealthKitAutoSyncFeature>> =
      'retryable';
    let attempted = false;
    try {
      const confirming = admission.recheck();
      if (confirming) await confirming;
      if (replayRequested && !demand.replayWorkouts)
        demand.replayWorkouts = await manualWorkoutHistoryReplayDue(
          options.repository,
          options.now(),
        );
      run.publish({ type: 'featureStarted', feature });
      attempted = true;
      try {
        outcome = await runHealthKitAutoSyncFeature(
          feature,
          admission.requestedAt(),
          admission.options,
          demand,
        );
        // Only a completed replay starts the manual window; a retryable one
        // leaves the next manual tap free to replay again.
        if (replayRequested && demand.replayWorkouts && outcome !== 'retryable')
          await recordWorkoutHistoryReplay(options.repository, options.now());
      } finally {
        // A dispatched read keeps its own cursor/commit. Its row can still
        // retire when the same repository confirms the feature is disabled.
        const stillSelected = admission.recheck();
        if (stillSelected) await stillSelected;
      }
    } catch (error) {
      if (error instanceof AutoSyncFeatureExcluded) {
        outcomes.delete(feature);
        run.publish({ type: 'featureExcluded', feature });
        continue;
      }
      outcome = 'retryable';
      reportHealthImportDiagnostic('import_failed');
    }
    const state = attempted
      ? outcome
      : (outcomes.get(feature)?.state ?? 'indeterminate');
    outcomes.set(feature, {
      attempted,
      retryable: outcome === 'retryable',
      state,
    });
    run.publish({ type: 'featureSettled', feature, outcome: state });
  }
}

export function summarizeAutoSyncPasses(
  outcomes: ReadonlyMap<HealthKitAutoSyncFeature, AutoSyncOutcome>,
): HealthKitAutoSyncResult {
  const attemptedFeatures = healthKitAutoSyncFeatures.filter(
    feature => outcomes.get(feature)?.attempted,
  );
  const retryable = [...outcomes.values()].some(outcome => outcome.retryable);
  if (attemptedFeatures.length === 0 && !retryable) {
    return { status: 'skipped', attemptedFeatures };
  }
  return { status: retryable ? 'retryable' : 'complete', attemptedFeatures };
}
