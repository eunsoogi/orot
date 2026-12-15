import type {
  HealthKitFeature,
  HealthKitNativeModule,
  HealthKitSampleChangesResult,
} from '../../types';
export function page(
  values: Partial<
    Extract<HealthKitSampleChangesResult, { status: 'completed' }>
  > = {},
): HealthKitSampleChangesResult {
  return {
    availability: 'available',
    status: 'completed',
    readAuthorization: 'notObservable',
    addedSamples: [],
    deletedSampleIds: [],
    cursor: null,
    hasMore: false,
    ...values,
  };
}

export function batchHealthKit(
  pages: HealthKitSampleChangesResult[],
): Pick<
  HealthKitNativeModule,
  'requestReadAuthorizations' | 'querySampleChanges'
> {
  return {
    requestReadAuthorizations: jest
      .fn()
      .mockImplementation(async (features: readonly HealthKitFeature[]) => {
        const unsupportedFeatures = features.filter(
          feature => feature === 'bodyMass',
        );
        const requestedFeatures = features.filter(
          feature => feature !== 'bodyMass',
        );
        if (requestedFeatures.length === 0) {
          return {
            availability: 'unsupportedFeature',
            requestStatus: 'notRequested',
            readAuthorization: 'notObservable',
            requestedFeatures: [],
            unsupportedFeatures,
          };
        }
        return {
          availability: 'available',
          requestStatus: 'completed',
          readAuthorization: 'notObservable',
          requestedFeatures,
          unsupportedFeatures,
        };
      }),
    querySampleChanges: jest.fn().mockImplementation(async () => {
      const next = pages.shift();
      if (!next) throw new Error('Unexpected HealthKit page request.');
      return next;
    }),
  };
}
