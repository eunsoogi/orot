import type { RecordRepository } from '@orot/storage';
import type {
  HealthKitAuthorizationResult,
  HealthKitNativeModule,
} from './types';

export type ObservationSyncRepository = Pick<
  RecordRepository,
  'getSyncCheckpoint' | 'transaction'
>;

export type ObservationSyncQueryClient = Pick<
  HealthKitNativeModule,
  'querySampleChanges'
>;

export type ObservationSyncRequestClient = Pick<
  HealthKitNativeModule,
  'requestReadAuthorization' | 'querySampleChanges'
>;

/** A batch supplies its authorization result; an opted-in repeat never requests access. */
export type ObservationSyncAuthorization =
  | {
      readonly authorization: HealthKitAuthorizationResult;
      readonly permissionPreviouslyRequested?: never;
      readonly rememberForAutoSync?: true;
      readonly healthKit: ObservationSyncQueryClient;
    }
  | {
      readonly authorization?: undefined;
      readonly permissionPreviouslyRequested: true;
      readonly rememberForAutoSync?: never;
      readonly healthKit: ObservationSyncQueryClient;
    }
  | {
      readonly authorization?: undefined;
      readonly permissionPreviouslyRequested?: false;
      readonly rememberForAutoSync?: true;
      readonly healthKit: ObservationSyncRequestClient;
    };
