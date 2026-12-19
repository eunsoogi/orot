import {
  createRecordRepository,
  runMigrations,
  type SqlExecutor,
} from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { attachReadableRecordList } from '../../storage/readableRecordList';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  medicalDocumentCatalogOwner,
  readMedicalDocumentCatalog,
  readMedicalDocumentForDisplay,
} from '../readMedicalDocumentForDisplay';

test('the document catalog only passes its own repository to the title and body loader', async () => {
  const id = 'synthetic-identical-document-id';
  const createdAt = '2032-01-01T00:00:00Z';
  const a = createHealthEvidenceTestDatabase();
  const b = createHealthEvidenceTestDatabase();
  const repositories = [a, b].map(f => createRecordRepository(f.database));
  const [old, replacement] = repositories;
  let current = old!;
  const owns = (candidate: typeof current) => candidate === current;
  const open = jest.fn(async () => current);
  try {
    for (const [index, [db, records]] of (
      [
        [a, old!],
        [b, replacement!],
      ] as const
    ).entries()) {
      await runMigrations(db.database);
      await records.put('source_record', {
        id,
        sourceKind: 'medical_document',
        title: index === 0 ? 'Synthetic document A' : 'Synthetic document B',
        ingestedAt: createdAt,
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
    }
    const [row] = await readMedicalDocumentCatalog(open, undefined, owns);
    const owner = medicalDocumentCatalogOwner(row!);
    if (!owner) throw new Error('Missing issued document-list ownership.');
    await expect(
      readMedicalDocumentForDisplay(open, id, owner, owns),
    ).resolves.toMatchObject({ title: 'Synthetic document A' });
    open.mockClear();
    current = replacement!;
    await expect(
      readMedicalDocumentForDisplay(open, id, owner, owns),
    ).resolves.toBeNull();
    expect(open).not.toHaveBeenCalled();
  } finally {
    a.close();
    b.close();
  }
});

const catalogDate = '2032-01-01T00:00:00Z';
function catalogSource(id: string) {
  return {
    id,
    sourceKind: 'medical_document' as const,
    title: id + '.pdf',
    ingestedAt: catalogDate,
    provenance: { origin: 'imported' as const, sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' as const },
  };
}
const insertCatalogFixture = (
  database: SqlExecutor,
  id: string,
  payload: string,
) =>
  database.execute(
    'INSERT INTO source_records (id, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?)',
    [id, catalogDate, catalogDate, payload],
  );

test('scopes every catalog look to an indexed page, keeps ties and excludes tombstoned sources', () =>
  withMigratedDatabase(async ({ database }) => {
    const records = attachReadableRecordList(
      createRecordRepository(database),
      database,
    );
    await records.put('source_record', catalogSource('a-medical'));
    await records.put('source_record', catalogSource('z-medical'));
    await records.put('source_record', catalogSource('y-tombstoned-medical'));
    await database.execute(
      'INSERT INTO source_deletion_tombstones (source_id) VALUES (?)',
      ['y-tombstoned-medical'],
    );
    for (let index = 0; index < 45; index++) {
      const id = 'legacy-audio-' + index;
      await insertCatalogFixture(
        database,
        id,
        JSON.stringify({
          ...catalogSource(id),
          sourceKind: 'audio_recording',
          recordedAt: catalogDate,
          legacyField: true,
        }),
      );
    }
    const query = jest.spyOn(database, 'execute');
    const unrelatedList = jest.spyOn(records, 'list');
    const documents = await readMedicalDocumentCatalog(async () => records);
    expect(documents.map(row => row.id)).toEqual(['z-medical', 'a-medical']);
    expect(unrelatedList).not.toHaveBeenCalled();
    const pages = query.mock.calls.filter(([sql]) =>
      sql.includes('AS seek_key'),
    );
    expect(pages).toHaveLength(3);
    const executed = await Promise.all(
      pages.map(([sql, parameters]) => database.execute(sql, parameters)),
    );
    expect(executed.map(page => page.rows.length)).toEqual([20, 20, 7]);
    const cursorOnlyAudio = executed
      .flatMap(page => page.rows)
      .filter(row => String(row.id).startsWith('legacy-audio-'));
    expect(cursorOnlyAudio).toHaveLength(45);
    expect(
      cursorOnlyAudio.every(
        row => row.document === null && row.identity_keys === null,
      ),
    ).toBe(true);
    for (const [index, [sql, parameters]] of pages.entries()) {
      const plan = await database.execute(
        'EXPLAIN QUERY PLAN ' + sql,
        parameters,
      );
      const details = plan.rows.map(row => String(row.detail));
      expect(
        details.some(line =>
          line.includes('USING INDEX source_records_recent_page_idx'),
        ),
      ).toBe(true);
      expect(
        details.some(line =>
          /USE TEMP B-TREE|SCAN source_records$/i.test(line),
        ),
      ).toBe(false);
      if (index > 0)
        expect(
          details.some(line =>
            /SEARCH source_records USING INDEX source_records_recent_page_idx/i.test(
              line,
            ),
          ),
        ).toBe(true);
    }
  }));

test.each([
  'repeated kind with escaped member',
  'mismatched medical source id',
])('does not admit a catalog row with %s', scenario =>
  withMigratedDatabase(async ({ database }) => {
    const records = attachReadableRecordList(
      createRecordRepository(database),
      database,
    );
    const id = 'bad-catalog-member';
    const source = catalogSource(id);
    const payload =
      scenario === 'repeated kind with escaped member'
        ? JSON.stringify({ ...source, sourceKind: 'audio_recording' }).slice(
            0,
            -1,
          ) + String.raw`,"\u0073ourceKind":"medical_document"}`
        : JSON.stringify({ ...source, id: 'wrong-catalog-source' });
    await insertCatalogFixture(database, id, payload);
    await expect(
      readMedicalDocumentCatalog(async () => records),
    ).rejects.toThrow(/medical document catalog identity/i);
  }),
);

test('does not publish a fetched catalog page after owner or route retirement', () =>
  withMigratedDatabase(async ({ database }) => {
    const records = attachReadableRecordList(
      createRecordRepository(database),
      database,
    );
    await records.put('source_record', catalogSource('retired-medical'));
    let begin!: () => void;
    let allow!: () => void;
    const started = new Promise<void>(resolve => {
      begin = resolve;
    });
    const release = new Promise<void>(resolve => {
      allow = resolve;
    });
    let owns = true;
    const execute = database.execute.bind(database);
    const gate = jest
      .spyOn(database, 'execute')
      .mockImplementation(async (sql, parameters) => {
        const reply = await execute(sql, parameters);
        if (sql.includes('AS seek_key')) {
          begin();
          await release;
        }
        return reply;
      });
    const page = readMedicalDocumentCatalog(
      async () => records,
      () => owns,
      () => owns,
    );
    await started;
    owns = false;
    allow();
    await expect(page).rejects.toThrow('Document catalog owner retired.');
    gate.mockRestore();
  }));
