import { configureHealthKitAutoSync } from '../autoSyncSettings';
import { MemoryObservationRepository } from '../commonObservations/testSupport';
import { page, sample } from '../sleep/testSupport/sleepImporterFixtures';

const now = () => '2026-12-08T09:00:00.000Z';
const granted = {
  availability: 'available' as const,
  requestStatus: 'completed' as const,
  readAuthorization: 'notObservable' as const,
  requestedFeatures: ['sleep'] as const,
  unsupportedFeatures: [],
};

test('reports the returned access request before the first refresh finishes', async () => {
  const repository = new MemoryObservationRepository();
  const onAuthorizationCompleted = jest.fn();
  let releaseRefresh!: () => void;
  const querySampleChanges = jest.fn(async () => {
    // The caller already knows the sheet returned while records still load.
    expect(onAuthorizationCompleted).toHaveBeenCalledTimes(1);
    await new Promise<void>(resolve => {
      releaseRefresh = resolve;
    });
    return page([sample('night')], 'sleep-anchor');
  });
  const configured = configureHealthKitAutoSync(['sleep'], {
    repository,
    healthKit: {
      requestReadAuthorizations: jest.fn(async () => granted),
      querySampleChanges,
    },
    now,
    onAuthorizationCompleted,
  });
  await new Promise<void>(resolve => setImmediate(() => resolve()));
  expect(onAuthorizationCompleted).toHaveBeenCalledTimes(1);
  releaseRefresh();
  await expect(configured).resolves.toMatchObject({ status: 'complete' });
  expect(onAuthorizationCompleted).toHaveBeenCalledTimes(1);
});

test.each([
  [
    'the request fails',
    jest.fn(async () => {
      throw Object.assign(new Error('native'), {
        code: 'HEALTHKIT_AUTHORIZATION_PRESENTATION_UNAVAILABLE',
      });
    }),
  ],
  [
    'Health data is unavailable',
    jest.fn(async () => ({
      ...granted,
      availability: 'unavailable' as const,
      requestedFeatures: [],
    })),
  ],
])('does not report completion when %s', async (_name, request) => {
  const onAuthorizationCompleted = jest.fn();
  const result = await configureHealthKitAutoSync(['sleep'], {
    repository: new MemoryObservationRepository(),
    healthKit: {
      requestReadAuthorizations: request as never,
      querySampleChanges: jest.fn(),
    },
    now,
    onAuthorizationCompleted,
  });
  expect(result.status).toBe('retryable');
  expect(onAuthorizationCompleted).not.toHaveBeenCalled();
});

test('a throwing callback does not stop the first refresh', async () => {
  const querySampleChanges = jest.fn(async () =>
    page([sample('night')], 'sleep-anchor'),
  );
  await expect(
    configureHealthKitAutoSync(['sleep'], {
      repository: new MemoryObservationRepository(),
      healthKit: {
        requestReadAuthorizations: jest.fn(async () => granted),
        querySampleChanges,
      },
      now,
      onAuthorizationCompleted() {
        throw new Error('left early');
      },
    }),
  ).resolves.toMatchObject({ status: 'complete' });
  expect(querySampleChanges).toHaveBeenCalledTimes(1);
});
