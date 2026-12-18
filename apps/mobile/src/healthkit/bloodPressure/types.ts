import type { FeatureAnchorRecoverySelection } from '../featureAnchorRecovery';
import type { MeasureHealthSyncOperation } from '../syncTimingDiagnostic';
import type { RecordMap, RecordRepository } from '@orot/storage';
import type {
  HealthKitNativeModule,
  HealthKitSampleChangesResult,
} from '../types';
import type { HealthKitSampleChangeAuthorizationOptions } from '../syncRecordSupport';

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

export type BloodPressureHealthKitClient = Pick<
  HealthKitNativeModule,
  'requestReadAuthorization' | 'querySampleChanges'
>;

export type BloodPressureRepository = Pick<
  RecordRepository,
  'getSyncCheckpoint' | 'transaction'
>;

interface BloodPressureSyncSharedOptions {
  readonly measureCommit?: MeasureHealthSyncOperation;
  readonly repository: BloodPressureRepository;
  readonly now: () => string;
  readonly anchorRecoverySelection?: FeatureAnchorRecoverySelection;
}

/** A selected batch may pass its result; standalone screens still request one feature. */
export type BloodPressureSyncOptions = BloodPressureSyncSharedOptions &
  HealthKitSampleChangeAuthorizationOptions;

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
