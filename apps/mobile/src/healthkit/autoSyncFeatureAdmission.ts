import { healthKitAutoSyncCheckpointKey } from './autoSyncCheckpoint';
import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';
import type { RunHealthKitAutoSyncOptions } from './autoSyncFeature';
import { autoSyncSelectionRevision } from './autoSyncSelectionRevision';

export class AutoSyncFeatureExcluded extends Error {}

/** Keep an already dispatched feature's cursor/commit lifecycle unchanged.
 * Check a stale marker just before its first real native call, including after
 * waiting on an inner per-feature importer queue. */
export function autoSyncFeatureAdmission(
  options: RunHealthKitAutoSyncOptions,
  feature: HealthKitAutoSyncFeature,
  capturedRequestedAt: string,
  stamp: object | undefined,
) {
  const { repository, healthKit } = options;
  let started = false;
  let requestedAt = capturedRequestedAt;
  const readChangedSelection = async () => {
    const pending = autoSyncSelectionRevision(repository)?.pending;
    if (pending?.size) await Promise.allSettled([...pending]);
    const current = autoSyncSelectionRevision(repository);
    if (current?.pending.size)
      throw new Error('HealthKit sync selection is unsettled.');
    const observed = current?.stamp;
    const checkpoint = await repository.getSyncCheckpoint(
      healthKitAutoSyncCheckpointKey(feature),
    );
    if (autoSyncSelectionRevision(repository)?.stamp !== observed)
      throw new Error('HealthKit sync selection changed during confirmation.');
    // Missing or unrecognized state cannot grant a read or retire its Retry row.
    if (checkpoint?.value === 'disabled') throw new AutoSyncFeatureExcluded();
    if (checkpoint?.value !== 'requested')
      throw new Error('HealthKit sync selection could not be confirmed.');
    requestedAt = checkpoint.updatedAt;
    stamp = observed;
  };
  const recheck = () =>
    autoSyncSelectionRevision(repository)?.stamp !== stamp
      ? readChangedSelection()
      : undefined;
  const invoke = <T>(read: () => Promise<T>): Promise<T> => {
    const start = () => {
      if (autoSyncSelectionRevision(repository)?.stamp !== stamp)
        throw new Error(
          'HealthKit sync selection changed before native dispatch.',
        );
      started = true;
      return read();
    };
    if (started) return read();
    const confirming = recheck();
    return confirming ? confirming.then(start) : start();
  };
  const querySamples = healthKit.querySamples;
  const queryMedicationDefinitions = healthKit.queryMedicationDefinitions;
  return {
    recheck,
    requestedAt: () => requestedAt,
    options: {
      ...options,
      healthKit: {
        querySampleChanges: (...args) =>
          invoke(() => healthKit.querySampleChanges(...args)),
        ...(querySamples && {
          querySamples: (...args: Parameters<typeof querySamples>) =>
            invoke(() => querySamples.apply(healthKit, args)),
        }),
        ...(queryMedicationDefinitions && {
          queryMedicationDefinitions: (
            ...args: Parameters<typeof queryMedicationDefinitions>
          ) => invoke(() => queryMedicationDefinitions.apply(healthKit, args)),
        }),
      },
    } satisfies RunHealthKitAutoSyncOptions,
  };
}
