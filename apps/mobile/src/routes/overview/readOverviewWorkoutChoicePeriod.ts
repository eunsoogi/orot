import type { RecordRepository } from '@orot/storage';
import { loadOverviewMetricSelectionProof } from './metricSelection';
import { readOwnedWorkoutPeriod } from '../../healthkit/ownedWorkoutPeriodRead';

export async function readOverviewWorkoutChoicePeriod(
  period: Parameters<typeof readOwnedWorkoutPeriod>[0],
  owner: Parameters<typeof readOwnedWorkoutPeriod>[1] & {
    readSavedSelection?: boolean;
    observeSelection?(witness: string | null): Promise<void>;
    repository: Pick<
      RecordRepository,
      'listHealthObservationPage' | 'getSyncCheckpoint'
    >;
  },
) {
  // The focused panel can be provisionally drawn from defaults. Only the
  // durable preference in this protected workout read can authorize dispatch.
  if (owner.readSavedSelection) {
    const preference = await loadOverviewMetricSelectionProof(owner.repository);
    if (!owner.current() || !preference.selection.includes('heartRate'))
      return {
        result: undefined,
        nativeUnavailable: false,
        transientBridgeFailure: undefined,
      };
    if (owner.observeSelection)
      await owner.observeSelection(preference.witness ?? null);
  }
  return readOwnedWorkoutPeriod(period, owner);
}

export function overviewWorkoutStorage() {
  return require('../../storage/secureDatabase') as Pick<
    typeof import('../../storage/secureDatabase'),
    | 'openLocalAgentMemoryDatabase'
    | 'isCurrentLocalAgentMemoryDatabase'
    | 'readIsolatedOverview'
  >;
}
