import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { LocalHealthEvidenceRecord } from '../localEvidenceQueries';
import { readUnloadedSources } from '../unloadedSources';

const at = '2026-10-02T00:00:00Z';
const row = (
  id: string,
  sources: string[],
  origin: 'imported' | 'derived' = 'derived',
) => {
  const record = HealthObservationSchema.parse({
    id,
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: {
      origin,
      sourceRecordIds: sources,
      ...(origin === 'imported' && { source: { system: 'healthkit' } }),
    },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept: 'heart_rate',
    value: { kind: 'quantity', amount: 72, unit: 'count/min' },
  });
  return { kind: 'health_observation' as const, record };
};
/** Only the kind, the ID and the sources of a candidate count here. */
const question = (...sources: string[]) =>
  ({
    kind: 'visit_question',
    record: { id: 'question', provenance: { sourceRecordIds: sources } },
  }) as unknown as LocalHealthEvidenceRecord;

async function read(candidates: readonly LocalHealthEvidenceRecord[]) {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    for (const { kind, record } of [
      row('import', ['named'], 'imported'),
      row('derived', ['deleted']),
    ])
      await records.put(kind, record);
    const execute = jest.spyOn(database, 'execute');
    const { present, readPresent } = await readUnloadedSources(
      database,
      database,
      candidates,
      [],
    );
    const statements = execute.mock.calls.length;
    const transaction = jest.spyOn(database, 'transaction');
    await records.delete('health_observation', 'import');
    transaction.mockClear();
    const later = [...(await readPresent())];
    return {
      present: [...present],
      statements,
      later,
      transactions: transaction.mock.calls.length,
    };
  } finally {
    close();
  }
}

test('one statement tells the named sources of a question from the absent ones', async () => {
  expect(await read([question('named', 'deleted', 'absent')])).toEqual({
    present: ['named'],
    statements: 1,
    later: [],
    transactions: 1,
  });
});

test('nothing is read, at the lookup or later, when every source has its row', async () => {
  const source = row('loaded', ['loaded']);
  expect(await read([question('loaded'), source])).toMatchObject({
    present: [],
    statements: 0,
    transactions: 0,
  });
});
