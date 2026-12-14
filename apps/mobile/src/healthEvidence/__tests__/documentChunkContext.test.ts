import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { readCurrentEvidenceChunks } from '../currentEvidenceChunks';

test('reads span and parent from the same statement even on an interleaved connection', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const database = connection.database;
    await runMigrations(database);
    const writer = createRecordRepository(database);
    const at = '2026-01-02T08:00:00.000Z';
    const imported = {
      id: 'synthetic-document',
      title: 'Synthetic previous title',
      sourceKind: 'medical_document' as const,
      ingestedAt: at,
      provenance: { origin: 'imported' as const, sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' as const },
    };
    await writer.put('source_record', imported);
    for (const id of ['page-a', 'page-b']) {
      await writer.put('evidence_span', {
        id,
        sourceRecordId: imported.id,
        ingestedAt: at,
        provenance: { origin: 'derived', sourceRecordIds: [imported.id] },
        reviewState: { status: 'unreviewed' },
        text: 'Synthetic excerpt',
        locator: {
          kind: 'document_range',
          pageNumber: 1,
          startOffset: 0,
          endOffset: 17,
        },
      });
    }
    const selected = ['page-b', 'page-a'].map(id => ({
      kind: 'evidence_span' as const,
      id,
    }));
    // An ordinary execute on this connection can run after one read's rows
    // materialize while the transaction callback still owns its executor.
    const priorSource = (
      await database.execute(
        'SELECT payload_json FROM source_records WHERE id = ?',
        [imported.id],
      )
    ).rows[0]?.payload_json;
    expect(typeof priorSource).toBe('string');
    let changed = false;
    const interleaved: SqlDatabase = {
      execute: (sql, parameters) => database.execute(sql, parameters),
      transaction: operation =>
        database.transaction(tx =>
          operation({
            ...tx,
            execute: async (sql, parameters) => {
              const snapshot = await tx.execute(sql, parameters);
              if (!changed && sql.includes('FROM evidence_spans')) {
                changed = true;
                await tx.execute(
                  'UPDATE source_records SET payload_json = ? WHERE id = ?',
                  [
                    JSON.stringify({
                      ...JSON.parse(String(priorSource)),
                      title: 'Synthetic current title',
                    }),
                    imported.id,
                  ],
                );
              }
              return snapshot;
            },
          }),
        ),
    };
    const prior = await readCurrentEvidenceChunks(interleaved, selected);
    expect(changed).toBe(true);
    expect(prior.map(chunk => chunk.metadata.evidenceId)).toEqual([
      'page-b',
      'page-a',
    ]);
    expect(prior.every(chunk => chunk.text.includes(imported.title))).toBe(
      true,
    );
    const current = await readCurrentEvidenceChunks(database, selected);
    expect(current.map(chunk => chunk.metadata.evidenceId)).toEqual([
      'page-b',
      'page-a',
    ]);
    expect(
      current.every(chunk => chunk.text.includes('Synthetic current title')),
    ).toBe(true);
    expect(current.every(chunk => !chunk.text.includes(imported.title))).toBe(
      true,
    );
  } finally {
    connection.close();
  }
});
