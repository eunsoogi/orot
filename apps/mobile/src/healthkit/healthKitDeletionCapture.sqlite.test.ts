import { visitHealthFixture } from '../agent/visitQuestions/testSupport/healthContextFixture';
import { citationsUseDeletion } from '../ragConversation/conversationHealthDeletion';
import {
  notifyLocalDataCleared,
  removedRecord,
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { commitHealthKitChanges } from './commitHealthKitChanges';

/** A reused record ID must not inherit what an earlier removal of the same
 * ID captured: when the new removal is not captured, it counts. */
test('an uncaptured removal is not judged by an earlier capture of the same ID', async () => {
  const f = await visitHealthFixture();
  try {
    const id = 'synthetic-reused';
    const remove = (captured: boolean) =>
      commitHealthKitChanges(
        captured
          ? f.records
          : {
              transaction: operation =>
                f.records.transaction(w => operation(w)),
            },
        async writer => Number(await writer.delete('health_observation', id)),
      );
    await f.records.put('health_observation', {
      ...f.observation,
      id,
      effectiveAt: '2012-01-01T00:00:00Z',
    });
    expect(await remove(true)).toBe(1);
    expect(citationsUseDeletion([f.item], new Set([id]))).toBe(false);
    await f.records.put('health_observation', { ...f.observation, id });
    expect(await remove(false)).toBe(1);
    expect(citationsUseDeletion([f.item], new Set([id]))).toBe(true);
  } finally {
    f.close();
  }
});

test('a local data clear drops every captured removal', async () => {
  const f = await visitHealthFixture();
  try {
    const id = f.observation.id;
    await commitHealthKitChanges(f.records, async writer =>
      Number(await writer.delete('health_observation', id)),
    );
    // Only the period facts are kept, not the value or its provenance.
    expect(removedRecord(id)).toEqual({
      kind: 'health_observation',
      effectiveAt: f.observation.effectiveAt,
      concept: 'heart_rate',
      observationKind: 'measurement',
      numeric: true,
    });
    notifyLocalDataCleared();
    expect(removedRecord(id)).toBeUndefined();
  } finally {
    f.close();
  }
});

test.each([
  ['moves a cited row out of the period', '2012-01-01T00:00:00Z', true],
  ['keeps the row inside the period', '2026-10-02T00:00:00Z', false],
] as const)(
  'an edit that %s is one removal event judged like the storage rule',
  async (_name, effectiveAt, affected) => {
    const f = await visitHealthFixture();
    const events: (ReadonlySet<string> | undefined)[] = [];
    const details: unknown[] = [];
    const stop = subscribeLocalSourceDeletion((_origin, ids) => {
      events.push(ids);
      details.push(
        sourceDeletionDetailsInDispatch()?.records?.get(f.observation.id),
      );
    });
    try {
      const { id } = f.observation;
      // Importers read the stored row before replacing it.
      await commitHealthKitChanges(f.records, async writer => {
        await writer.get('health_observation', id);
        await writer.put('health_observation', {
          ...f.observation,
          effectiveAt,
        });
        return 0;
      });
      expect(events).toEqual([new Set([id])]);
      // Listeners read the same event's details synchronously.
      expect(details).toEqual([removedRecord(id)]);
      expect(sourceDeletionDetailsInDispatch()).toBeUndefined();
      expect(citationsUseDeletion([f.item], new Set([id]))).toBe(affected);
      // A rewrite that keeps every period fact is not a removal.
      await commitHealthKitChanges(f.records, async writer => {
        await writer.get('health_observation', id);
        await writer.put('health_observation', {
          ...f.observation,
          effectiveAt,
          ingestedAt: '2026-12-01T00:00:00Z',
        });
        return 0;
      });
      expect(events).toHaveLength(1);
    } finally {
      stop();
      f.close();
    }
  },
);

/** Capture SQL runs only for a commit that deletes rows it did not read. */
test('capture statements per commit: none for inserts and edits, a few for deletes', async () => {
  const f = await visitHealthFixture();
  try {
    let statements = 0;
    const repository = {
      transaction: <T>(
        operation: Parameters<typeof f.records.transaction<T>>[0],
      ) =>
        f.records.transaction((writer, sql) =>
          operation(writer, {
            execute: (query, parameters) => {
              if (/sqlite_temp_schema|healthkit_deleted_rows/.test(query))
                statements++;
              return sql!.execute(query, parameters);
            },
          }),
        ),
    };
    const count = async (
      write: Parameters<typeof commitHealthKitChanges>[1],
    ) => {
      statements = 0;
      await commitHealthKitChanges(repository, write);
      return statements;
    };
    const ids = Array.from({ length: 40 }, (_, i) => `synthetic-${i}`);
    const insert = (offset: string) => async (writer: RecordWriterLike) => {
      for (const id of ids)
        await writer.put('health_observation', {
          ...f.observation,
          id: id + offset,
        });
      return 0;
    };
    const remove = (offset: string) => async (writer: RecordWriterLike) => {
      let n = 0;
      for (const id of ids)
        n += Number(await writer.delete('health_observation', id + offset));
      return n;
    };
    const edit = async (writer: RecordWriterLike) => {
      for (const id of ids) {
        const row = await writer.get('health_observation', id + 'a');
        await writer.put('health_observation', {
          ...row!,
          effectiveAt: '2012-01-01T00:00:00Z',
        });
      }
      return 0;
    };
    expect(await count(insert('a'))).toBe(0);
    expect(await count(insert('b'))).toBe(0);
    expect(await count(edit)).toBe(0);
    // Installing on a new connection, then the armed capture once installed.
    expect(await count(remove('a'))).toBe(10);
    expect(await count(remove('b'))).toBe(4);
  } finally {
    f.close();
  }
});

type RecordWriterLike = Parameters<
  Parameters<typeof commitHealthKitChanges>[1]
>[0];
