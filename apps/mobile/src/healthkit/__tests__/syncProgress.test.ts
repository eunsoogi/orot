import {
  refreshHealthKitAutoSyncSelection,
  runHealthKitAutoSync,
} from '../autoSync';
import {
  healthKitAutoSyncCheckpointKey,
  loadHealthKitAutoSyncStatus,
  saveHealthKitAutoSyncSelection,
} from '../autoSyncCheckpoint';
import {
  observeHealthSyncTiming,
  type HealthSyncTiming,
} from '../syncTimingDiagnostic';
import { MemoryObservationRepository } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { deferred } from '../unifiedImport/testSupport';
import {
  getHealthKitSyncProgress,
  subscribeHealthKitSyncProgress,
  type HealthKitSyncProgressEvent,
} from '../syncProgress';
import type { HealthKitSampleChangesResult } from '../types';

async function setup() {
  const repository = new MemoryObservationRepository();
  await saveHealthKitAutoSyncSelection(
    repository,
    ['heartRate', 'steps'],
    () => observedAt,
  );
  const held = deferred<HealthKitSampleChangesResult>();
  const reached = deferred<void>();
  const querySampleChanges = jest.fn(
    async ({ feature }: { feature: string }) => {
      if (feature === 'heartRate') throw new Error('synthetic read failure');
      reached.resolve();
      return held.promise;
    },
  );
  const options = {
    repository,
    healthKit: { querySampleChanges },
    now: () => observedAt,
  };
  return { options, held, reached };
}

test('the runner emits one start and one settle per requested category, in order, with its outcome', async () => {
  const { options, held } = await setup();
  const events: HealthKitSyncProgressEvent[] = [];
  const unsubscribe = subscribeHealthKitSyncProgress((_progress, event) =>
    events.push(event),
  );
  try {
    const run = runHealthKitAutoSync(options);
    held.resolve(page({ cursor: 'steps-next' }));
    await expect(run).resolves.toEqual({
      status: 'retryable',
      attemptedFeatures: ['heartRate', 'steps'],
    });
  } finally {
    unsubscribe();
  }
  expect(events).toEqual([
    { type: 'runStarted' },
    { type: 'passStarted', features: ['heartRate', 'steps'], followUp: false },
    { type: 'featureStarted', feature: 'heartRate' },
    { type: 'featureSettled', feature: 'heartRate', outcome: 'retryable' },
    { type: 'featureStarted', feature: 'steps' },
    { type: 'featureSettled', feature: 'steps', outcome: 'complete' },
    { type: 'runSettled', status: 'retryable' },
  ]);
  expect(getHealthKitSyncProgress()).toEqual({
    phase: 'idle',
    settledStatus: 'retryable',
    runSettlement: { status: 'retryable' },
    features: [
      { feature: 'heartRate', state: 'retryable' },
      { feature: 'steps', state: 'complete' },
    ],
    succeededCount: 1,
    failedCount: 1,
  });
});

test('a request that joins a running pass sees the progress so far, then a preparing phase until its pass', async () => {
  const { options, held, reached } = await setup();
  const run = runHealthKitAutoSync(options);
  await reached.promise;
  // A late subscriber reads what already settled instead of starting at zero.
  expect(getHealthKitSyncProgress()).toEqual({
    phase: 'running',
    features: [
      { feature: 'heartRate', state: 'retryable' },
      { feature: 'steps', state: 'running' },
    ],
    succeededCount: 0,
    failedCount: 1,
  });
  const saved = refreshHealthKitAutoSyncSelection(options);
  expect(getHealthKitSyncProgress().phase).toBe('preparing');
  const phases: string[] = [];
  const unsubscribe = subscribeHealthKitSyncProgress(progress =>
    phases.push(progress.phase),
  );
  try {
    held.resolve(page({ cursor: 'steps-next' }));
    await Promise.all([run, saved]);
  } finally {
    unsubscribe();
  }
  expect(phases).toContain('running');
  expect(phases.at(-1)).toBe('idle');
});

async function readsWithoutWaiting(
  features: readonly ('heartRate' | 'steps')[],
) {
  const repository = new MemoryObservationRepository();
  await saveHealthKitAutoSyncSelection(repository, features, () => observedAt);
  const querySampleChanges = jest.fn(async ({ feature }: { feature: string }) =>
    page({ cursor: `${feature}-next` }),
  );
  const options = {
    repository,
    healthKit: { querySampleChanges },
    now: () => observedAt,
  };
  return { repository, options };
}

test('a category whose request marker cannot be read counts as a failed unit', async () => {
  const { repository, options } = await readsWithoutWaiting([
    'heartRate',
    'steps',
  ]);
  const read = repository.getSyncCheckpoint.bind(repository);
  repository.getSyncCheckpoint = (async (key: string) => {
    if (key === healthKitAutoSyncCheckpointKey('heartRate')) {
      throw new Error('synthetic read failure');
    }
    return read(key);
  }) as typeof repository.getSyncCheckpoint;
  await expect(runHealthKitAutoSync(options)).resolves.toMatchObject({
    status: 'retryable',
  });
  // Progress must not reach 100% while a unit is still failing.
  expect(getHealthKitSyncProgress()).toMatchObject({
    features: [
      { feature: 'heartRate', state: 'retryable' },
      { feature: 'steps', state: 'complete' },
    ],
    succeededCount: 1,
    failedCount: 1,
  });
});

test('runSettled is published after the run status is saved', async () => {
  const { repository, options } = await readsWithoutWaiting(['steps']);
  const seen: Promise<unknown>[] = [];
  const unsubscribe = subscribeHealthKitSyncProgress((_progress, event) => {
    if (event.type === 'runSettled') {
      seen.push(loadHealthKitAutoSyncStatus(repository));
    }
  });
  try {
    await runHealthKitAutoSync(options);
  } finally {
    unsubscribe();
  }
  expect(seen).toHaveLength(1);
  await expect(seen[0]).resolves.toMatchObject({ status: 'complete' });
});

test('timing diagnostics carry only per-category timings and page reads', async () => {
  const { options } = await readsWithoutWaiting(['heartRate', 'steps']);
  const timings: HealthSyncTiming[] = [];
  const stop = observeHealthSyncTiming(timing => timings.push(timing));
  try {
    await runHealthKitAutoSync(options);
  } finally {
    stop();
  }
  expect(timings).toEqual([
    {
      kind: 'feature',
      feature: 'heartRate',
      durationMs: expect.any(Number),
      pageReads: 1,
      sourceWaitMs: expect.any(Number),
      storageCommitMs: expect.any(Number),
    },
    {
      kind: 'feature',
      feature: 'steps',
      durationMs: expect.any(Number),
      pageReads: 1,
      sourceWaitMs: expect.any(Number),
      storageCommitMs: expect.any(Number),
    },
  ]);
});
