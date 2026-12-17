import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';
import type {
  HealthKitSyncFeatureProgress,
  HealthKitSyncFeatureState,
  HealthKitSyncProgress,
  HealthKitSyncProgressEvent,
} from './syncProgress';

export function reduceHealthKitSyncProgress(
  progress: HealthKitSyncProgress,
  event: HealthKitSyncProgressEvent,
): HealthKitSyncProgress {
  switch (event.type) {
    case 'authorizationFailed':
      return progress;
    case 'runStarted':
      return withFeatures('preparing', []);
    case 'followUpQueued':
      return withFeatures('preparing', progress.features);
    case 'passStarted': {
      const kept = event.followUp
        ? progress.features.filter(
            item => !event.features.includes(item.feature),
          )
        : [];
      return withFeatures('running', [
        ...kept,
        ...event.features.map(feature => ({
          feature,
          state: 'pending' as const,
        })),
      ]);
    }
    case 'featureStarted':
      return withState(progress, event.feature, 'running');
    case 'featureExcluded':
      return withFeatures(
        progress.phase,
        progress.features.filter(item => item.feature !== event.feature),
      );
    case 'featureSettled':
      return withState(progress, event.feature, event.outcome);
    case 'runRetired':
      return withFeatures('idle', progress.features);
    case 'runSettled':
      return {
        ...withFeatures('idle', progress.features),
        settledStatus: event.status,
        runSettlement: { status: event.status },
      };
  }
}

function withState(
  progress: HealthKitSyncProgress,
  feature: HealthKitAutoSyncFeature,
  state: HealthKitSyncFeatureState,
): HealthKitSyncProgress {
  const listed = progress.features.some(item => item.feature === feature);
  const features = listed
    ? progress.features.map(item =>
        item.feature === feature ? { feature, state } : item,
      )
    : [...progress.features, { feature, state }];
  return withFeatures(progress.phase, features);
}

function withFeatures(
  phase: HealthKitSyncProgress['phase'],
  features: readonly HealthKitSyncFeatureProgress[],
): HealthKitSyncProgress {
  const count = (state: HealthKitSyncFeatureState) =>
    features.filter(item => item.state === state).length;
  return {
    phase,
    features,
    succeededCount: count('complete') + count('noChange'),
    failedCount: count('retryable'),
  };
}
