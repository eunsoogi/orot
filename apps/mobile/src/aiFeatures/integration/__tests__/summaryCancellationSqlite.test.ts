import type { SqlDatabase } from '@orot/storage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';

test('rolls back a cancelled append after inserting a summary and preserves existing history', async () => {
  const f = await healthContextFixture();
  try {
    await f.storage.append(f.saved);
    const controller = new AbortController();
    const database: SqlDatabase = {
      ...f.database,
      transaction: operation =>
        f.database.transaction(tx =>
          operation({
            ...tx,
            async execute(sql, parameters) {
              const result = await tx.execute(sql, parameters);
              if (sql.startsWith('INSERT INTO symptom_summary_runs'))
                controller.abort();
              return result;
            },
          }),
        ),
    };
    const store = createSymptomSummaryStorage(database);
    await store.list();
    await expect(
      store.append({ ...f.saved, id: 'cancelled' }, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(await f.storage.read('cancelled')).toBeNull();
    expect(await f.storage.read(f.saved.id)).toEqual(f.saved);
    expect(
      (
        await f.database.execute(
          'SELECT summary_id FROM symptom_summary_periods',
        )
      ).rows,
    ).toEqual([{ summary_id: f.saved.id }]);
  } finally {
    f.close();
  }
});

test('a cancellation after commit reports success and retrying the same identity stays idempotent', async () => {
  const f = await healthContextFixture();
  try {
    await f.storage.list();
    const controller = new AbortController();
    let abortAfterCommit = false;
    const database: SqlDatabase = {
      ...f.database,
      async transaction(operation) {
        await f.database.transaction(operation);
        if (abortAfterCommit) controller.abort();
      },
    };
    const store = createSymptomSummaryStorage(database);
    await store.list();
    abortAfterCommit = true;
    await expect(
      store.append(f.saved, controller.signal),
    ).resolves.toBeUndefined();
    expect(controller.signal.aborted).toBe(true);
    expect(await f.storage.read(f.saved.id)).toEqual(f.saved);
    await f.storage.append(f.saved);
    expect(await f.storage.list()).toHaveLength(1);
    expect(
      (
        await f.database.execute(
          'SELECT summary_id FROM symptom_summary_periods',
        )
      ).rows,
    ).toEqual([{ summary_id: f.saved.id }]);
  } finally {
    f.close();
  }
});

test('a failed write preserves the older summary and the same row can be written afterwards', async () => {
  const f = await healthContextFixture();
  try {
    await f.storage.append(f.saved);
    await f.database.execute(
      "CREATE TRIGGER fail_new_summary BEFORE INSERT ON symptom_summary_runs BEGIN SELECT RAISE(ABORT, 'write failed'); END",
    );
    const next = { ...f.saved, id: 'next' };
    await expect(f.storage.append(next)).rejects.toThrow('write failed');
    expect(await f.storage.read(f.saved.id)).toEqual(f.saved);
    expect(await f.storage.list()).toHaveLength(1);
    await f.database.execute('DROP TRIGGER fail_new_summary');
    await f.storage.append(next);
    expect(await f.storage.list()).toHaveLength(2);
    expect(await f.storage.read('next')).toMatchObject({
      sources: [
        { kind: 'health_context_period', scope: { window: f.report.window } },
      ],
    });
  } finally {
    f.close();
  }
});
