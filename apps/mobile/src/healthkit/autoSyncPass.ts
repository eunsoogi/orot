import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import type { HealthKitSyncProgressPublisher } from './syncProgress';
import {
  healthKitAutoSyncCheckpointKey,
  healthKitAutoSyncFeatures,
  type HealthKitAutoSyncFeature,
} from './autoSyncCheckpoint';
import {
  syncHealthKitAutoSyncFeature,
  type HealthKitAutoSyncDemand,
  type RunHealthKitAutoSyncOptions,
} from './autoSyncFeature';
import {
  autoSyncFeatureAdmission,
  AutoSyncFeatureExcluded,
} from './autoSyncFeatureAdmission';
import { autoSyncSelectionRevision } from './autoSyncSelectionRevision';
import type { HealthKitAutoSyncResult } from './autoSync';

export type AutoSyncOutcome = {
  readonly attempted: boolean;
  readonly retryable: boolean;
};

/** The part of the in-flight run that joined requests may change mid-pass. */
export interface AutoSyncPassState {
  readonly publish: HealthKitSyncProgressPublisher;
  /** Categories whose turn in the current pass has already begun. */
  readonly reached: Set<HealthKitAutoSyncFeature>;
  readonly demand: HealthKitAutoSyncDemand;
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
          checkpoint => ({ checkpoint }),
          () => null,
        ),
    ),
  );
  run.publish({
    type: 'passStarted',
    // An unreadable request marker still counts as a unit, so a failed read
    // can never let the shared progress reach 100%.
    features: scope.filter((_feature, index) => {
      const request = requests[index];
      return !request || request.checkpoint?.value === 'requested';
    }),
    followUp,
  });

  for (const [index, feature] of scope.entries()) {
    run.reached.add(feature);
    const demand = { ...run.demand };
    const request = requests[index];
    if (!request) {
      reportHealthImportDiagnostic('import_failed');
      // The unchanged cursor and request marker make the same category retryable next launch.
      outcomes.set(feature, { attempted: false, retryable: true });
      run.publish({
        type: 'featureSettled',
        feature,
        outcome: 'retryable',
      });
      continue;
    }
    const checkpoint = request.checkpoint;
    if (checkpoint?.value !== 'requested') {
      outcomes.delete(feature);
      if (followUp) run.publish({ type: 'featureExcluded', feature });
      continue;
    }
    const admission = autoSyncFeatureAdmission(
      options,
      feature,
      checkpoint.updatedAt,
      stamp,
    );
    let retryable = true;
    let attempted = false;
    try {
      const confirming = admission.recheck();
      if (confirming) await confirming;
      run.publish({ type: 'featureStarted', feature });
      attempted = true;
      try {
        retryable = await syncHealthKitAutoSyncFeature(
          feature,
          admission.requestedAt(),
          admission.options,
          demand,
        );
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
      retryable = true;
      reportHealthImportDiagnostic('import_failed');
    }
    outcomes.set(feature, { attempted, retryable });
    run.publish({
      type: 'featureSettled',
      feature,
      outcome: retryable ? 'retryable' : 'complete',
    });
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
