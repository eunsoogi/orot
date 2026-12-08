import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import { publishHealthKitSyncProgress } from './syncProgress';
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
import type { HealthKitAutoSyncResult } from './autoSync';

export type AutoSyncOutcome = {
  readonly attempted: boolean;
  readonly retryable: boolean;
};

/** The part of the in-flight run that joined requests may change mid-pass. */
export interface AutoSyncPassState {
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
  publishHealthKitSyncProgress({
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
      publishHealthKitSyncProgress({
        type: 'featureSettled',
        feature,
        outcome: 'retryable',
      });
      continue;
    }
    const checkpoint = request.checkpoint;
    if (checkpoint?.value !== 'requested') {
      outcomes.delete(feature);
      continue;
    }
    publishHealthKitSyncProgress({ type: 'featureStarted', feature });
    let retryable = true;
    try {
      retryable = await syncHealthKitAutoSyncFeature(
        feature,
        checkpoint.updatedAt,
        options,
        demand,
      );
    } catch {
      reportHealthImportDiagnostic('import_failed');
    }
    outcomes.set(feature, { attempted: true, retryable });
    publishHealthKitSyncProgress({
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
