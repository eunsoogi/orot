import {
  observeHealthImportDiagnostics,
  reportHealthImportDiagnostic,
  type HealthImportDiagnostic,
} from '../healthImportDiagnostic';

test('reports only fixed fixture categories and retires the owning observer', () => {
  const first = jest.fn();
  const stopFirst = observeHealthImportDiagnostics(first);
  reportHealthImportDiagnostic('fixture_ready');
  reportHealthImportDiagnostic('private sample' as HealthImportDiagnostic);
  expect(first).toHaveBeenCalledTimes(1);
  expect(first).toHaveBeenCalledWith('fixture_ready');
  const second = jest.fn();
  const stopSecond = observeHealthImportDiagnostics(second);
  stopFirst();
  reportHealthImportDiagnostic('status_write_failed');
  expect(second).toHaveBeenCalledWith('status_write_failed');
  stopSecond();
  reportHealthImportDiagnostic('authorization_failed');
  expect(second).toHaveBeenCalledTimes(1);
});

test('a broken observer does not change the operation', () => {
  const stop = observeHealthImportDiagnostics(() => {
    throw new Error('synthetic');
  });
  expect(() => reportHealthImportDiagnostic('import_failed')).not.toThrow();
  stop();
});

import { configureHealthKitAutoSync } from '../autoSyncSettings';
import { MemoryObservationRepository } from '../commonObservations/testSupport';
import { page } from '../commonObservations/testSupport/sync';

const authorization = {
  availability: 'available' as const,
  requestStatus: 'completed' as const,
  readAuthorization: 'notObservable' as const,
  requestedFeatures: ['heartRate'] as const,
  unsupportedFeatures: [],
};

test.each(['authorization', 'import', 'status'] as const)(
  'distinguishes the %s failure without changing its retryable result',
  async failure => {
    const repository = new MemoryObservationRepository();
    const events = jest.fn();
    const stop = observeHealthImportDiagnostics(events);
    const transaction = repository.transaction.bind(repository);
    let writes = 0;
    jest.spyOn(repository, 'transaction').mockImplementation(async work => {
      writes += 1;
      if (failure === 'status' && (writes === 3 || writes === 4))
        throw new Error('private');
      return transaction(work);
    });
    try {
      const result = await configureHealthKitAutoSync(['heartRate'], {
        repository,
        now: () => '2026-12-02T00:00:00.000Z',
        healthKit: {
          requestReadAuthorizations: jest.fn(async () => {
            if (failure === 'authorization') throw new Error('private');
            return authorization;
          }),
          querySampleChanges: jest.fn(async () => {
            if (failure === 'import') throw new Error('private');
            return page({ cursor: 'synthetic' });
          }),
        },
      });
      expect(result.status).toBe('retryable');
      if (failure === 'status') expect(writes).toBe(4);
      expect(events.mock.calls.map(([value]) => value)).toContain(
        failure === 'authorization'
          ? 'authorization_failed'
          : failure === 'import'
            ? 'import_failed'
            : 'status_write_failed',
      );
      expect(JSON.stringify(events.mock.calls)).not.toContain('private');
    } finally {
      stop();
    }
  },
);
