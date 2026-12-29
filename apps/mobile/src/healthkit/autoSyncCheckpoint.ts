import type { AggregateSyncStatusOrder } from './aggregateSyncStatusOrder';
import { commitAutoSyncSelection } from './autoSyncSelectionRevision';
import { areHealthImportsOff } from './healthImportRetirement';
import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import { healthKitAutoSyncRequestKey } from './automaticHealthMetadataKeys';
import { trySaveHealthKitRefreshStatus } from '../storage/workoutStepAnchorContract';
import type { RecordRepository } from '@orot/storage';
import {
  commonObservationFeatures,
  type CommonObservationFeature,
} from './commonObservations/types';

export const healthKitAutoSyncFeatures = [
  ...commonObservationFeatures,
  'bloodPressure',
  'medications',
  'sleep',
] as const;

export type HealthKitAutoSyncFeature =
  CommonObservationFeature | 'bloodPressure' | 'medications' | 'sleep';
export type HealthKitAutoSyncStatus = 'complete' | 'retryable';

export const healthKitAutoSyncStatusCheckpointKey =
  'healthkit:auto-sync:last-status';

/** This stores an opt-in choice, not a HealthKit read-permission grant. */
export function healthKitAutoSyncCheckpointKey(
  feature: HealthKitAutoSyncFeature,
): string {
  return healthKitAutoSyncRequestKey(feature);
}

/** Loads only explicit opt-ins; disabled markers keep a saved off choice stable. */
export async function loadHealthKitAutoSyncSelection(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
  { requireKnown = false }: { readonly requireKnown?: boolean } = {},
): Promise<HealthKitAutoSyncFeature[]> {
  const checkpoints = await Promise.all(
    healthKitAutoSyncFeatures.map(feature =>
      repository.getSyncCheckpoint(healthKitAutoSyncCheckpointKey(feature)),
    ),
  );
  if (
    requireKnown &&
    checkpoints.some(
      row => row && row.value !== 'requested' && row.value !== 'disabled',
    )
  )
    throw new Error('HealthKit selection checkpoint is unknown.');
  return healthKitAutoSyncFeatures.filter(
    (_feature, index) => checkpoints[index]?.value === 'requested',
  );
}

/** Saves category choices without touching imported records or sample cursors. */
export async function saveHealthKitAutoSyncSelection(
  repository: Pick<RecordRepository, 'transaction'>,
  selected: readonly HealthKitAutoSyncFeature[],
  now: () => string,
): Promise<void> {
  const selection = new Set(selected);
  await commitAutoSyncSelection(repository, () =>
    repository.transaction(async writer => {
      for (const feature of healthKitAutoSyncFeatures) {
        await writer.putSyncCheckpoint({
          key: healthKitAutoSyncCheckpointKey(feature),
          value: selection.has(feature) ? 'requested' : 'disabled',
          updatedAt: now(),
        });
      }
    }),
  );
}

/** Keeps the latest aggregate refresh state for Settings without storing record data. */
export async function saveHealthKitAutoSyncStatus(
  repository: Pick<RecordRepository, 'transaction'>,
  status: HealthKitAutoSyncStatus,
  now: () => string,
  current: () => boolean = () => true,
  order?: AggregateSyncStatusOrder,
): Promise<'committed' | 'retired'> {
  if (!current() || areHealthImportsOff() || order?.superseded())
    return 'retired';
  let acknowledged = false;
  const observed = order && {
    superseded: order.superseded,
    committed() {
      acknowledged = true;
      order.committed();
    },
  };
  try {
    if (
      await trySaveHealthKitRefreshStatus(
        repository,
        status,
        now,
        current,
        observed,
      )
    )
      return current() && (acknowledged || !order?.superseded())
        ? 'committed'
        : 'retired';
  } catch (error) {
    // A native commit receipt can precede a later JS completion error.
    if (acknowledged) return current() ? 'committed' : 'retired';
    if (!current()) return 'retired';
    throw error;
  }
  try {
    let written = false;
    await repository.transaction(async writer => {
      if (!current() || order?.superseded()) return;
      await writer.putSyncCheckpoint({
        key: healthKitAutoSyncStatusCheckpointKey,
        value: status,
        updatedAt: now(),
      });
      if (!current()) throw new Error('HealthKit status owner expired.');
      written = true;
    });
    if (written) order?.committed();
    return written && current() ? 'committed' : 'retired';
  } catch (error) {
    reportHealthImportDiagnostic('status_write_repository');
    throw error;
  }
}

/** Rejects unknown stored values so a corrupted marker cannot look like success. */
export async function loadHealthKitAutoSyncStatus(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
): Promise<{
  readonly status: HealthKitAutoSyncStatus;
  readonly updatedAt: string;
} | null> {
  const checkpoint = await repository.getSyncCheckpoint(
    healthKitAutoSyncStatusCheckpointKey,
  );
  if (checkpoint?.value !== 'complete' && checkpoint?.value !== 'retryable') {
    return null;
  }
  return { status: checkpoint.value, updatedAt: checkpoint.updatedAt };
}

/** Keeps a user-selected category eligible for query-only refreshes on later launches. */
export async function rememberHealthKitAutoSyncRequest(
  repository: Pick<RecordRepository, 'transaction'>,
  feature: HealthKitAutoSyncFeature,
  now: () => string,
): Promise<void> {
  await commitAutoSyncSelection(repository, () =>
    repository.transaction(writer =>
      writer.putSyncCheckpoint({
        key: healthKitAutoSyncCheckpointKey(feature),
        value: 'requested',
        updatedAt: now(),
      }),
    ),
  );
}
