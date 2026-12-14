import type {
  HealthKitAuthorizationResult,
  HealthKitNativeModule,
  HealthKitSampleSnapshot,
} from './types';

export function nonEmpty(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Retain only non-empty HealthKit device metadata fields, or omit the device object entirely. */
export function healthKitDeviceMetadata(
  device: HealthKitSampleSnapshot['device'],
): HealthKitSampleSnapshot['device'] | undefined {
  if (!device) return undefined;
  const result = {
    ...(nonEmpty(device.manufacturer)
      ? { manufacturer: device.manufacturer }
      : {}),
    ...(nonEmpty(device.model) ? { model: device.model } : {}),
    ...(nonEmpty(device.hardwareVersion)
      ? { hardwareVersion: device.hardwareVersion }
      : {}),
    ...(nonEmpty(device.softwareVersion)
      ? { softwareVersion: device.softwareVersion }
      : {}),
  };
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Keeps a source replay from changing a record whose stored evidence is unchanged. */
export function preserveIngestedAt<T extends { readonly ingestedAt: string }>(
  existing: T | null,
  candidate: T,
): T {
  if (!existing) return candidate;
  const withExistingIngestTime = {
    ...candidate,
    ingestedAt: existing.ingestedAt,
  };
  return JSON.stringify(withExistingIngestTime) === JSON.stringify(existing)
    ? existing
    : candidate;
}

/** Authorization and HealthKit client contract shared by sample-change sync pipelines. */
export type HealthKitSampleChangeAuthorizationOptions =
  | {
      readonly authorization: HealthKitAuthorizationResult;
      readonly permissionPreviouslyRequested?: never;
      readonly rememberForAutoSync?: true;
      readonly healthKit: Pick<HealthKitNativeModule, 'querySampleChanges'>;
    }
  | {
      readonly authorization?: undefined;
      readonly permissionPreviouslyRequested: true;
      readonly rememberForAutoSync?: never;
      readonly healthKit: Pick<HealthKitNativeModule, 'querySampleChanges'>;
    }
  | {
      readonly authorization?: undefined;
      readonly permissionPreviouslyRequested?: false;
      readonly rememberForAutoSync?: true;
      readonly healthKit: Pick<
        HealthKitNativeModule,
        'requestReadAuthorization' | 'querySampleChanges'
      >;
    };
