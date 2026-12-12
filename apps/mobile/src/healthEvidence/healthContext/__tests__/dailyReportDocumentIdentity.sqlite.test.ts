import { runMigrations, STORAGE_TABLES } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { readDailyReportSnapshot } from '../dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../dailyReportWindow';

const importedAt = '2035-01-01T06:00:00.000Z';
const examDate = '2035-01-01T00:00:00+00:00';

test.each(['current', 'mismatched'] as const)(
  'admits only the exact selected document excerpt into Daily snapshot and lineage (%s)',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    const { database } = connection;
    try {
      await runMigrations(database);
      const document = syntheticCheckupDocument();
      await saveSyntheticDocument(database, document, examDate, importedAt);
      const [excerpt] = makeMedicalDocumentEvidenceSpans(document, importedAt);
      if (!excerpt) throw new Error('The synthetic document has no excerpt.');

      const calendar = createDailyReportCalendarWindow({
        localDate: '2035-01-01',
        timeZone: 'UTC',
        requestedAt: '2035-01-01T12:00:00Z',
      });
      if (calendar.status !== 'ready') throw new Error('Invalid fixture day.');
      const read = (sourceIds: readonly string[]) =>
        readDailyReportSnapshot(database, calendar.context, { sourceIds });

      if (mode === 'mismatched') {
        // Model the corrupt stored row without touching its selected SQL identity.
        const change = await database.execute(
          `UPDATE ${STORAGE_TABLES.evidence_span.table}
           SET payload_json = json_set(payload_json, '$.id', ?) WHERE id = ?`,
          ['synthetic-mismatched-excerpt', excerpt.id],
        );
        expect(change.rowsAffected).toBe(1);
        await expect(read([document.id])).rejects.toThrow(
          'Daily report document excerpt identity mismatch.',
        );
        const unrelated = await read(['synthetic-absent-source']);
        expect(unrelated.values).toEqual([]);
        expect(unrelated.lineage).toEqual([]);
        return;
      }

      const snapshot = await read([document.id]);
      expect(snapshot.values).toEqual([
        expect.objectContaining({
          kind: 'source_record',
          record: expect.objectContaining({ id: document.id }),
        }),
        expect.objectContaining({
          kind: 'evidence_span',
          record: expect.objectContaining({
            id: excerpt.id,
            sourceRecordId: document.id,
            text: excerpt.text,
          }),
        }),
      ]);
      const sources = snapshot.sourceSnapshot.records;
      expect(sources.map(source => source.recordId)).toEqual([
        document.id,
        excerpt.id,
      ]);
      const lineage = snapshot.lineage.find(
        entry => entry.source === 'evidence_span',
      );
      expect(lineage).toMatchObject({
        recordId: excerpt.id,
        localId: excerpt.id,
        revision: sources[1]?.revision,
      });
    } finally {
      connection.close();
    }
  },
);
