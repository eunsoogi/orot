import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';

export type DerivedInspectionFeature =
  'restingHeartRate' | 'walkingHeartRateAverage';

export function healthKitAutoSyncRequestKey(feature: HealthKitAutoSyncFeature) {
  return `healthkit:auto-sync-requested:${feature}`;
}

export function derivedInspectionCheckpointKey(
  feature: DerivedInspectionFeature,
) {
  return `healthkit:derived-discrete-inspection:v1:${feature}`;
}
