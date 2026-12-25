import { HealthObservationSchema } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { LocalHealthEvidenceRecord } from '../localEvidenceQueries';
import { readUnloadedSources } from '../unloadedSources';

const at = '2026-10-02T00:00:00Z';
const row = (id: string, sources: string[]) => {
  const record = HealthObservationSchema.parse({
    id,
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: { origin: 'derived', sourceRecordIds: sources },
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

async function read(
  candidates: readonly LocalHealthEvidenceRecord[],
  withheld: string[] = [],
) {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    await records.put('health_observation', row('derived', ['named']).record);
    const execute = jest.spyOn(database, 'execute');
    const { present, readPresent } = await readUnloadedSources(
      database,
      database,
      candidates,
      [],
      new Set(withheld),
    );
    const statements = execute.mock.calls.length;
    await records.delete('health_observation', 'derived');
    return {
      present: [...present],
      statements,
      later: [...(await readPresent())],
    };
  } finally {
    close();
  }
}

test('one statement tells the named sources of a question from the absent ones', async () => {
  expect(await read([question('named', 'absent')])).toEqual({
    present: ['named'],
    statements: 1,
    later: [],
  });
});

test('nothing is read when every source has its row', async () => {
  const source = row('loaded', ['loaded']);
  expect(await read([question('loaded'), source])).toMatchObject({
    present: [],
    statements: 0,
  });
});

test('a row cannot vouch for a source that only it names', async () => {
  expect((await read([row('derived', ['named'])])).present).toEqual([]);
});

test('a source that is stored but withheld is not present', async () => {
  expect((await read([question('derived')], ['derived'])).present).toEqual([]);
});
