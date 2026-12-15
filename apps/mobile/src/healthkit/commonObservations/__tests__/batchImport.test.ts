import { page, batchHealthKit as healthKit } from '../testSupport/samplePages';
import { deferred } from '../../../../test-support/deferred';
import type { HealthKitBatchAuthorizationResult } from '../../types';
import { importCommonObservations } from '../importer';
import { healthKitSample, MemoryObservationRepository } from '../testSupport';

describe('batched common observation imports', () => {
  it('requests selected features once before queries or repository writes', async () => {
    const repository = new MemoryObservationRepository();
    const health = healthKit([
      page({
        addedSamples: [healthKitSample('heartRate')],
        cursor: 'heart-rate-anchor',
      }),
    ]);
    const authorization = deferred<HealthKitBatchAuthorizationResult>();
    const authorizationStarted = deferred<void>();
    const requestReadAuthorizations = jest.fn(() => {
      authorizationStarted.resolve();
      return authorization.promise;
    });
    Object.assign(health, { requestReadAuthorizations });
    const transaction = jest.spyOn(repository, 'transaction');

    const importing = importCommonObservations({
      features: ['heartRate', 'bodyMass'],
      healthKit: health,
      repository,
      now: () => '2026-10-05T10:00:00.000Z',
    });
    await authorizationStarted.promise;

    expect(requestReadAuthorizations).toHaveBeenCalledTimes(1);
    expect(requestReadAuthorizations).toHaveBeenCalledWith([
      'heartRate',
      'bodyMass',
    ]);
    expect(health.querySampleChanges).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();

    authorization.resolve({
      availability: 'available',
      requestStatus: 'completed',
      readAuthorization: 'notObservable',
      requestedFeatures: ['heartRate'],
      unsupportedFeatures: ['bodyMass'],
    });
    await expect(importing).resolves.toMatchObject({
      status: 'partial',
      importedCount: 1,
      readAuthorization: 'notObservable',
    });
    expect(health.querySampleChanges).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('skips permission and data access when the selection is empty', async () => {
    const repository = new MemoryObservationRepository();
    const health = healthKit([]);
    await expect(
      importCommonObservations({
        features: [],
        healthKit: health,
        repository,
        now: () => '2026-10-05T10:00:00.000Z',
      }),
    ).resolves.toMatchObject({ status: 'empty', importedCount: 0 });
    expect(health.requestReadAuthorizations).not.toHaveBeenCalled();
    expect(health.querySampleChanges).not.toHaveBeenCalled();
  });

  it('coalesces repeat imports and retries after a failed authorization', async () => {
    const repository = new MemoryObservationRepository();
    const authorization = deferred<HealthKitBatchAuthorizationResult>();
    const health = healthKit([
      page({
        addedSamples: [healthKitSample('heartRate')],
        cursor: 'heart-rate-anchor',
      }),
    ]);
    const requestReadAuthorizations = jest
      .fn()
      .mockReturnValueOnce(Promise.reject(new Error('request failed')))
      .mockReturnValueOnce(authorization.promise);
    Object.assign(health, { requestReadAuthorizations });

    await expect(
      importCommonObservations({
        features: ['heartRate'],
        healthKit: health,
        repository,
        now: () => '2026-10-05T10:00:00.000Z',
      }),
    ).rejects.toThrow('request failed');
    expect(health.querySampleChanges).not.toHaveBeenCalled();
    expect(repository.transactionsCommitted).toBe(0);

    const retry = importCommonObservations({
      features: ['heartRate'],
      healthKit: health,
      repository,
      now: () => '2026-10-05T10:00:00.000Z',
    });
    const overlappingRetry = importCommonObservations({
      features: ['heartRate'],
      healthKit: health,
      repository,
      now: () => '2026-10-05T10:00:00.000Z',
    });
    await Promise.resolve();
    expect(requestReadAuthorizations).toHaveBeenCalledTimes(2);
    expect(health.querySampleChanges).not.toHaveBeenCalled();

    authorization.resolve({
      availability: 'available',
      requestStatus: 'completed',
      readAuthorization: 'notObservable',
      requestedFeatures: ['heartRate'],
      unsupportedFeatures: [],
    });
    await expect(retry).resolves.toMatchObject({ status: 'complete' });
    await expect(overlappingRetry).resolves.toMatchObject({
      status: 'complete',
    });
    expect(health.querySampleChanges).toHaveBeenCalledTimes(1);
    expect(repository.transactionsCommitted).toBe(1);
  });
});
