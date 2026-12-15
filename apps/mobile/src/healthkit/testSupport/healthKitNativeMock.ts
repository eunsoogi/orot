import type { HealthKitNativeModule } from '../types';

export function healthKitNativeMock(): jest.Mocked<HealthKitNativeModule> {
  return {
    getAvailability: jest.fn().mockResolvedValue({ status: 'available' }),
    requestReadAuthorization: jest.fn().mockResolvedValue({
      availability: 'available',
      requestStatus: 'completed',
      readAuthorization: 'notObservable',
    }),
    requestReadAuthorizations: jest.fn().mockImplementation(async features => ({
      availability: 'available',
      requestStatus: 'completed',
      readAuthorization: 'notObservable',
      requestedFeatures: features,
      unsupportedFeatures: [],
    })),
    querySamples: jest.fn().mockResolvedValue({
      availability: 'available',
      status: 'completed',
      readAuthorization: 'notObservable',
      samples: [],
    }),
    queryMedicationDefinitions: jest.fn().mockResolvedValue({
      availability: 'available',
      status: 'completed',
      readAuthorization: 'notObservable',
      completeSnapshot: true,
      medications: [],
    }),
    querySampleChanges: jest.fn().mockResolvedValue({
      availability: 'available',
      status: 'completed',
      readAuthorization: 'notObservable',
      addedSamples: [],
      deletedSampleIds: [],
      cursor: null,
      hasMore: false,
    }),
  };
}
