import {
  createRecordRepository,
  localQueryTimestampKey,
  runMigrations,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { makeMedicalDocumentEvidenceSpans } from '../../medicalDocuments/medicalDocumentImportRecords';
import { createMedicalDocumentExamDateService } from '../../medicalDocuments/medicalDocumentExamDateService';
import {
  SYNTHETIC_IMPORTED_AT,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import { savedReportDocumentNoticeSql } from '../reportDocumentNotices';

test('only typed exact Possibility periods get a PDF notice; individual date, deletion and Undo leave all bodies immutable', async () => {
  const opened = openSqliteTestDatabase(':memory:');
  const db = opened.database;
  try {
    await runMigrations(db);
    await db.transaction(setupConversationArtifactSchema);
    const openedAt = '2035-02-20T02:00:00.000Z';
    const from = localQueryTimestampKey('2035-02-20T00:00:00+09:00');
    const to = localQueryTimestampKey('2035-02-21T00:00:00+09:00');
    const next = localQueryTimestampKey('2035-02-22T00:00:00+09:00');
    await db.execute(
      "INSERT INTO conversation_artifact_sessions(id,generation,version,hidden) SELECT 's',generation,0,0 FROM conversation_artifact_generation WHERE singleton=1",
    );
    const ids = [
      'same',
      'other',
      'no-period',
      'mixed',
      'legacy',
      'retired-summary',
      'stale-owner',
    ] as const;
    for (const id of ids) {
      await db.execute(
        'INSERT INTO conversation_artifacts VALUES (?, ?, ?, ?)',
        [
          id,
          's',
          openedAt,
          JSON.stringify({
            entryIntent:
              id === 'retired-summary' ? 'health-summary' : 'possibilities',
            status: 'complete',
            ...(id === 'legacy'
              ? {}
              : {
                  possibilityOverviewOriginal: {
                    report: { version: 1 },
                    provenance: 'synthetic',
                  },
                }),
          }),
        ],
      );
      await db.execute(
        "INSERT INTO conversation_requests(id,session_id,session_version,question,created_at,status) VALUES (?, 's', ?, 'Synthetic question', ?, 'completed')",
        [id, id === 'stale-owner' ? 1 : 0, openedAt],
      );
      await db.execute(
        "INSERT INTO conversation_completions VALUES (?, 's', ?)",
        [id, id],
      );
      if (id === 'no-period') continue;
      await db.execute(
        'INSERT INTO conversation_artifact_periods(artifact_id,topic,from_key,to_key) VALUES (?, ?, ?, ?)',
        [
          id,
          'measurements',
          id === 'other' ? to : from,
          id === 'other' ? next : to,
        ],
      );
      if (id === 'mixed')
        await db.execute(
          'INSERT INTO conversation_artifact_periods(artifact_id,topic,from_key,to_key) VALUES (?,?,?,?)',
          [id, 'sleep', from, next],
        );
    }
    const saved = () =>
      db.execute(
        'SELECT id,result_json FROM conversation_artifacts ORDER BY id',
      );
    const before = (await saved()).rows;
    const targets = () =>
      Promise.all(
        ids.map(
          async id =>
            (
              await db.execute(
                `SELECT ${savedReportDocumentNoticeSql('r.id')} AS marked FROM conversation_artifacts r WHERE r.id=?`,
                [id],
              )
            ).rows[0]?.marked,
        ),
      );
    const older = syntheticCheckupDocument();
    const newer = syntheticCheckupDocument(
      '00000000-0000-4000-8000-000000000002',
    );
    await saveSyntheticDocument(db, older);
    expect(await targets()).toEqual([0, 0, 0, 0, 0, 0, 0]);
    const records = createRecordRepository(db);
    const setDate = createMedicalDocumentExamDateService(async () => records);
    await setDate(older.id, '2035-02-20', 'Asia/Seoul');
    expect(await targets()).toEqual([1, 0, 0, 0, 0, 0, 0]);
    await saveSyntheticDocument(db, newer, '2035-02-20T00:00:00+09:00');
    await setDate(older.id, '2035-02-21', 'Asia/Seoul');
    expect(await targets()).toEqual([1, 1, 0, 0, 0, 0, 0]);
    await db.execute(
      'INSERT INTO source_deletion_tombstones(source_id) VALUES (?)',
      [newer.id],
    );
    expect(await targets()).toEqual([0, 1, 0, 0, 0, 0, 0]);
    await db.execute(
      'DELETE FROM source_deletion_tombstones WHERE source_id=?',
      [newer.id],
    );
    expect(await targets()).toEqual([0, 1, 0, 0, 0, 0, 0]);
    await records.delete('source_record', older.id);
    expect(await targets()).toEqual([0, 0, 0, 0, 0, 0, 0]);
    const effectiveAt = '2035-02-20T00:00:00+09:00';
    const [section] = newer.sections;
    if (!section) throw new Error('Missing synthetic PDF page');
    const [first, second] = makeMedicalDocumentEvidenceSpans(
      {
        ...newer,
        sections: [
          section,
          { ...section, id: `${newer.id}-page-2`, pageNumber: 2 },
        ],
      },
      SYNTHETIC_IMPORTED_AT,
    );
    if (!first || !second) throw new Error('Missing synthetic PDF spans');
    // Remove the existing first page before reindexing two real pages.
    await records.delete('evidence_span', first.id);
    for (const page of [first, second])
      await records.put('evidence_span', { ...page, effectiveAt });
    expect(await targets()).toEqual([1, 0, 0, 0, 0, 0, 0]);
    await records.delete('evidence_span', first.id);
    expect(await targets()).toEqual([1, 0, 0, 0, 0, 0, 0]);
    await records.delete('evidence_span', second.id);
    expect(await targets()).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(await records.get('source_record', newer.id)).not.toBeNull();

    for (const page of [first, second])
      await records.put('evidence_span', { ...page, effectiveAt });
    for (const [page, expected] of [
      [first, 1],
      [second, 0],
    ] as const) {
      await records.put('evidence_span', {
        ...page,
        effectiveAt,
        locator: { kind: 'text_range', startOffset: 0, endOffset: 4 },
      });
      expect(await targets()).toEqual([expected, 0, 0, 0, 0, 0, 0]);
    }
    expect(await records.get('source_record', newer.id)).not.toBeNull();
    // Same repository upsert can change a span owner under an identical ID.
    // Moving the final searchable page removes only its old source's notice.
    const destination = syntheticCheckupDocument(
      '00000000-0000-4000-8000-000000000003',
    );
    await saveSyntheticDocument(db, destination, effectiveAt);
    const [oldPage] = destination.sections;
    if (!oldPage) throw new Error('Missing older synthetic PDF page');
    await records.delete('evidence_span', oldPage.id);
    await records.put('evidence_span', { ...first, effectiveAt });
    await records.put('evidence_span', {
      ...first,
      sourceRecordId: destination.id,
      provenance: { ...first.provenance, sourceRecordIds: [destination.id] },
      effectiveAt,
    });
    const markers = await db.execute(
      'SELECT document_id FROM saved_report_new_document_notices WHERE artifact_id=?',
      ['same'],
    );
    expect(markers.rows).toEqual([{ document_id: destination.id }]);
    await records.delete('evidence_span', first.id);
    await db.execute(
      "UPDATE conversation_artifact_sessions SET version=2 WHERE id='s'",
    );
    await records.put('evidence_span', { ...first, effectiveAt });
    expect(await targets()).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect((await saved()).rows).toEqual(before);
  } finally {
    opened.close();
  }
});
