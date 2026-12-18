import { saveHealthKitAutoSyncSelection } from '../autoSyncCheckpoint';
import { commitAutoSyncSelection } from '../autoSyncSelectionRevision';
import { healthKitSample } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import { stepsFixture } from '../testSupport/ordinaryAnchorRecoveryFixture';

const reject = () =>
  Object.assign(new Error('Synthetic decode failure'), {
    code: 'INVALID_CURSOR',
  });

test('a newly re-enabled preference cannot revive a stale failed native read, even with the same saved timestamp', async () => {
  const fixture = await stepsFixture();
  let toggleDuringOldRead = true;
  fixture.native.querySampleChanges.mockImplementation(async ({ cursor }) => {
    if (cursor === fixture.old.value) {
      if (toggleDuringOldRead) {
        // Use actual committed preference writes. Same display timestamp
        // deliberately cannot stand in for the old owner's admission revision.
        await saveHealthKitAutoSyncSelection(
          fixture.repository,
          [],
          () => observedAt,
        );
        await saveHealthKitAutoSyncSelection(
          fixture.repository,
          ['steps'],
          () => observedAt,
        );
        toggleDuringOldRead = false;
      }
      throw reject();
    }
    return page({
      cursor: 'replacement',
      addedSamples: [healthKitSample('steps')],
    });
  });
  try {
    await expect(fixture.run()).resolves.toMatchObject({ status: 'retryable' });
    expect(
      fixture.native.querySampleChanges.mock.calls.map(
        ([query]) => query.cursor,
      ),
    ).toEqual([fixture.old.value]);
    expect(await fixture.repository.getSyncCheckpoint(fixture.old.key)).toEqual(
      fixture.old,
    );
    expect(await fixture.repository.list('health_observation')).toEqual([]);
    await expect(fixture.run()).resolves.toMatchObject({ status: 'complete' });
    expect(
      fixture.native.querySampleChanges.mock.calls.map(
        ([query]) => query.cursor,
      ),
    ).toEqual([fixture.old.value, fixture.old.value, null]);
    expect(
      await fixture.repository.getSyncCheckpoint(fixture.old.key),
    ).toMatchObject({ value: 'replacement' });
  } finally {
    fixture.sqlite.close();
  }
});

test('a disable and re-enable after the null replay dispatch cannot authorize the returned row', async () => {
  const fixture = await stepsFixture();
  fixture.native.querySampleChanges.mockImplementation(async ({ cursor }) => {
    if (cursor === fixture.old.value) throw reject();
    await saveHealthKitAutoSyncSelection(
      fixture.repository,
      [],
      () => observedAt,
    );
    await saveHealthKitAutoSyncSelection(
      fixture.repository,
      ['steps'],
      () => observedAt,
    );
    return page({
      cursor: 'replacement',
      addedSamples: [healthKitSample('steps')],
    });
  });
  try {
    await expect(fixture.run()).resolves.toMatchObject({ status: 'retryable' });
    expect(
      fixture.native.querySampleChanges.mock.calls.map(
        ([query]) => query.cursor,
      ),
    ).toEqual([fixture.old.value, null]);
    expect(await fixture.repository.getSyncCheckpoint(fixture.old.key)).toEqual(
      fixture.old,
    );
    expect(await fixture.repository.list('health_observation')).toEqual([]);
  } finally {
    fixture.sqlite.close();
  }
});

test('selection ownership moving after the replacement SQL statement still rolls back rows and anchor', async () => {
  const onReplacement = jest.fn<Promise<void>, []>();
  const fixture = await stepsFixture(async (_sql, bindings) => {
    if (bindings?.includes('replacement')) await onReplacement();
  });
  onReplacement.mockImplementation(async () => {
    // Cross the same revision boundary right after the SQL write, with no
    // changed row or displayed timestamp to reveal the concurrent intent.
    await commitAutoSyncSelection(fixture.repository, async () => {});
  });
  fixture.native.querySampleChanges.mockImplementation(async ({ cursor }) => {
    if (cursor === fixture.old.value) throw reject();
    return page({
      cursor: 'replacement',
      addedSamples: [healthKitSample('steps')],
    });
  });
  try {
    await expect(fixture.run()).resolves.toMatchObject({ status: 'retryable' });
    expect(onReplacement).toHaveBeenCalledTimes(1);
    expect(await fixture.repository.getSyncCheckpoint(fixture.old.key)).toEqual(
      fixture.old,
    );
    expect(await fixture.repository.list('health_observation')).toEqual([]);
  } finally {
    fixture.sqlite.close();
  }
});
