import type { MeasureHealthSyncOperation } from '../syncTimingDiagnostic';
import type { RecordMap } from '@orot/storage';
import type { HealthKitSampleChangesResult } from '../types';
import type {
  ObservationSyncAuthorization,
  ObservationSyncRepository,
  ObservationSyncRequestClient,
} from '../observationSyncTypes';

export const bloodPressureSampleTypeIdentifiers = {
  correlation: 'HKCorrelationTypeIdentifierBloodPressure',
  systolic: 'HKQuantityTypeIdentifierBloodPressureSystolic',
  diastolic: 'HKQuantityTypeIdentifierBloodPressureDiastolic',
} as const;

export type BloodPressureComponent = 'systolic' | 'diastolic';
export type BloodPressureObservation = RecordMap['health_observation'];
export interface BloodPressureMappedCorrelation {
  readonly correlationId: string;
  readonly observations: readonly BloodPressureObservation[];
}
export type BloodPressureChangePage = Extract<
  HealthKitSampleChangesResult,
  { readonly status: 'completed' }
>;

export type BloodPressureHealthKitClient = ObservationSyncRequestClient;

export type BloodPressureRepository = ObservationSyncRepository;

interface BloodPressureSyncSharedOptions {
  readonly measureCommit?: MeasureHealthSyncOperation;
  readonly repository: BloodPressureRepository;
  readonly now: () => string;
}

/** A selected batch may pass its result; standalone screens still request one feature. */
export type BloodPressureSyncOptions = BloodPressureSyncSharedOptions &
  ObservationSyncAuthorization;

export interface BloodPressureSyncResult {
  readonly status: 'completed' | 'notRun' | 'partial';
  readonly readAuthorization: 'notObservable';
  readonly upserted: number;
  readonly deleted: number;
  readonly cursorAdvanced: boolean;
}

/** Correlation-based IDs let one HealthKit deletion remove both pressure values. */
export function bloodPressureObservationId(
  correlationId: string,
  component: BloodPressureComponent,
): string {
  return (
    'healthkit-blood-pressure:' + correlationId.toLowerCase() + ':' + component
  );
}
