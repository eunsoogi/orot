import { createRecordRepository, runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import type { HealthKitNativeModule } from '../../types';
import { mapDoseEvent } from '../doseEventMapper';
import { syncDoseEventChanges } from '../doseEventSync';
import { DOSE_EVENT_CHECKPOINT_KEY } from '../syncTypes';
import { doseSample, now, page } from '../testSupport';

const sample = (index: number, status: 'taken' | 'notLogged' = 'taken') => ({
  ...doseSample(status, 'Synthetic HealthKit importer'),
  id: 'synthetic-dose-' + String(index).padStart(5, '0'),
});

async function setup() {
  const fixture = openOpSqliteFileQueue();
  try {
    const database = guardedNativeDatabase(fixture.database);
    const repository = createRecordRepository(database);
    await runMigrations(database);
    await completeCanonicalLocalStorageSetup(database, repository, () => true);
    return { fixture, database, repository };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}

test.each([false, true])(
  'batches fresh dose pages and resumes from the last committed anchor (explicit reset: %s)',
  async explicitReset => {
    const { fixture, repository, database } = await setup();
    try {
      const inputs = Array.from({ length: 401 }, (_, index) =>
        sample(index, index % 2 === 0 ? 'taken' : 'notLogged'),
      );
      const visited: (string | null)[] = [];
      const requests = new Set<number>();
      const resets: (boolean | undefined)[] = [];
      let interrupt = true;
      const querySampleChanges = (async (
        request: Parameters<HealthKitNativeModule['querySampleChanges']>[0],
      ) => {
        const cursor = request.cursor ?? null;
        const start = Number(cursor ?? 0);
        visited.push(cursor);
        resets.push(request.resetAnchor);
        requests.add(request.limit);
        if (interrupt && start === 200)
          throw new Error('Synthetic interruption');
        const end = Math.min(start + request.limit, inputs.length);
        return page(
          inputs.slice(start, end),
          String(end),
          [],
          end < inputs.length,
        );
      }) as HealthKitNativeModule['querySampleChanges'];
      const counts = { read: 0, insert: 0, statements: 0 };
      fixture.observeWorker(sql => {
        counts.statements++;
        if (sql.startsWith('SELECT payload_json FROM dose_events'))
          counts.read++;
        if (sql.startsWith('INSERT INTO dose_events')) counts.insert++;
      });
      const client = { querySampleChanges };
      await expect(
        syncDoseEventChanges(
          client,
          repository,
          null,
          () => now,
          explicitReset,
        ),
      ).rejects.toThrow('Synthetic interruption');
      const checkpoint = await repository.getSyncCheckpoint(
        DOSE_EVENT_CHECKPOINT_KEY,
      );
      expect(checkpoint?.value).toBe('200');
      interrupt = false;
      await expect(
        syncDoseEventChanges(client, repository, checkpoint, () => now),
      ).resolves.toEqual({
        status: 'completed',
        upserted: 201,
        deleted: 0,
        cursorAdvanced: true,
      });
      fixture.observeWorker();
      expect(visited).toEqual([null, '200', '200', '400']);
      expect([...requests]).toEqual([200]);
      expect(resets).toEqual([
        explicitReset ? true : undefined,
        undefined,
        undefined,
        undefined,
      ]);
      expect(
        (await repository.getSyncCheckpoint(DOSE_EVENT_CHECKPOINT_KEY))?.value,
      ).toBe('401');
      expect(await repository.list('dose_event')).toEqual(
        inputs.map(input => mapDoseEvent(input, now)),
      );
      expect(
        (
          await database.execute(
            'SELECT count(*) AS count FROM dose_events WHERE recorded_at IS NOT NULL',
          )
        ).rows,
      ).toEqual([{ count: 0 }]);
      expect(counts).toMatchObject({ read: 1, insert: 3 });
      // Allow bookkeeping changes without regressing to a per-dose round trip.
      expect(counts.statements).toBeLessThan(45);
    } finally {
      await fixture.close();
    }
  },
  30_000,
);

test('rejecting the checkpoint rolls back fresh doses; mixed edits and deletes keep typed semantics', async () => {
  const { fixture, repository } = await setup();
  try {
    const first = [sample(1), sample(2)];
    const fresh = [sample(3), sample(4)];
    let response = page(first, 'first');
    const client = {
      querySampleChanges: (async () =>
        response) as HealthKitNativeModule['querySampleChanges'],
    };
    await syncDoseEventChanges(client, repository, null, () => now);
    const checkpoint = await repository.getSyncCheckpoint(
      DOSE_EVENT_CHECKPOINT_KEY,
    );
    response = page(fresh, 'second');
    fixture.delayWorker(async sql => {
      if (sql.startsWith('INSERT INTO healthkit_sync_checkpoints'))
        throw new Error('Synthetic checkpoint rejection');
    });
    const notifyCommitted = jest.fn();
    await expect(
      syncDoseEventChanges(
        client,
        repository,
        checkpoint,
        () => now,
        false,
        [],
        undefined,
        notifyCommitted,
      ),
    ).rejects.toThrow('Synthetic checkpoint rejection');
    expect(notifyCommitted).not.toHaveBeenCalled();
    fixture.delayWorker();
    expect(
      (await repository.getSyncCheckpoint(DOSE_EVENT_CHECKPOINT_KEY))?.value,
    ).toBe('first');
    expect(await repository.list('dose_event')).toEqual(
      first.map(input => mapDoseEvent(input, now)),
    );

    const later = '2026-10-06T10:00:00.000Z';
    response = page([sample(1, 'notLogged'), fresh[0]!], 'mixed', [
      first[1]!.id,
    ]);
    await expect(
      syncDoseEventChanges(client, repository, checkpoint, () => later),
    ).resolves.toMatchObject({ upserted: 2, deleted: 1, cursorAdvanced: true });
    expect(await repository.list('dose_event')).toEqual([
      mapDoseEvent(sample(1, 'notLogged'), later),
      mapDoseEvent(fresh[0]!, later),
    ]);
    expect(
      (await repository.getSyncCheckpoint(DOSE_EVENT_CHECKPOINT_KEY))?.value,
    ).toBe('mixed');
  } finally {
    await fixture.close();
  }
});
