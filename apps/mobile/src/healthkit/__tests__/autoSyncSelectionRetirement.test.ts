import { getHealthKitSyncProgress } from '../syncProgress';
import {
  saveHealthKitAutoSyncSelection,
  saveHealthKitAutoSyncStatus,
} from '../autoSyncCheckpoint';
import { runHealthKitAutoSync } from '../autoSync';
import { MemoryObservationRepository } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../sampleChangesCheckpoint';
import type { HealthKitSampleChangesQuery } from '../types';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(accept => {
    resolve = accept;
  });
  return { promise, resolve };
}

const now = () => observedAt;

test('a disabled queued feature never starts while healthy and empty reads settle normally', async () => {
  const repository = new MemoryObservationRepository();
  await saveHealthKitAutoSyncSelection(
    repository,
    ['heartRate', 'steps', 'bodyMass'],
    now,
  );
  await saveHealthKitAutoSyncStatus(repository, 'retryable', now);
  const stepCursor = healthKitSampleChangesCheckpointKey('steps', 'steps');
  await repository.transaction(writer =>
    writer.putSyncCheckpoint({
      key: stepCursor,
      value: 'retained-step-anchor',
      updatedAt: now(),
    }),
  );
  const firstRead = deferred();
  const release = deferred();
  const querySampleChanges = jest.fn(
    async ({ feature }: HealthKitSampleChangesQuery) => {
      if (feature === 'heartRate') {
        firstRead.resolve();
        await release.promise;
      }
      if (feature === 'steps') throw Error('Disabled read was dispatched');
      return page();
    },
  );
  const run = runHealthKitAutoSync({
    repository,
    healthKit: { querySampleChanges },
    now,
  });
  await firstRead.promise;
  await saveHealthKitAutoSyncSelection(
    repository,
    ['heartRate', 'bodyMass'],
    now,
  );
  release.resolve();
  await expect(run).resolves.toEqual({
    status: 'complete',
    attemptedFeatures: ['heartRate', 'bodyMass'],
  });
  expect(
    querySampleChanges.mock.calls.map(([request]) => request.feature),
  ).toEqual(['heartRate', 'bodyMass']);
  expect(getHealthKitSyncProgress().features).toEqual([
    { feature: 'heartRate', state: 'noChange' },
    { feature: 'bodyMass', state: 'noChange' },
  ]);
  await expect(repository.getSyncCheckpoint(stepCursor)).resolves.toMatchObject(
    { value: 'retained-step-anchor' },
  );
});

test('a selection committed during cursor lookup fences the first native call', async () => {
  const repository = new MemoryObservationRepository();
  await saveHealthKitAutoSyncSelection(repository, ['steps'], now);
  const cursor = healthKitSampleChangesCheckpointKey('steps', 'steps');
  const selected = deferred();
  const release = deferred();
  const original = repository.getSyncCheckpoint.bind(repository);
  jest.spyOn(repository, 'getSyncCheckpoint').mockImplementation(async key => {
    if (key === cursor) {
      selected.resolve();
      await release.promise;
    }
    return original(key);
  });
  const querySampleChanges = jest.fn(async () => page());
  const run = runHealthKitAutoSync({
    repository,
    healthKit: { querySampleChanges },
    now,
  });
  await selected.promise;
  await saveHealthKitAutoSyncSelection(repository, [], now);
  release.resolve();
  await expect(run).resolves.toEqual({
    status: 'skipped',
    attemptedFeatures: [],
  });
  expect(querySampleChanges).not.toHaveBeenCalled();
  expect(getHealthKitSyncProgress().features).toEqual([]);
});
