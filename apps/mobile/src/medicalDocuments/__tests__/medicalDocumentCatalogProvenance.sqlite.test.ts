import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { attachReadableRecordList } from '../../storage/readableRecordList';
import {
  medicalDocumentCatalogOwner,
  ownMedicalDocumentDisplaySelection,
  readMedicalDocumentCatalog,
  readMedicalDocumentForDisplay,
} from '../readMedicalDocumentForDisplay';

test.each(['replace original', 'tombstone'])(
  'catalog detail cannot attach evidence to the selected original after %s',
  reason =>
    withMigratedDatabase(async ({ database }) => {
      const records = attachReadableRecordList(
        createRecordRepository(database),
        database,
      );
      const id = 'same-stored-id';
      const source = {
        id,
        sourceKind: 'medical_document' as const,
        title: 'synthetic-import.pdf',
        ingestedAt: '2032-01-01T00:00:00Z',
        provenance: { origin: 'imported' as const, sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' as const },
        contentHash: 'sha256:' + 'a'.repeat(64),
      };
      const open = async () => records;
      const owns = () => true;
      await records.put('source_record', source);
      const [row] = await readMedicalDocumentCatalog(open, undefined, owns);
      const owner = medicalDocumentCatalogOwner(row!);
      if (!owner) throw new Error('Missing selected document ownership.');
      const selected = ownMedicalDocumentDisplaySelection(owner, () => true);
      await expect(
        readMedicalDocumentForDisplay(open, id, selected, owns),
      ).resolves.toMatchObject({ id, contentHash: source.contentHash });
      const evidence = records.evidenceSpans.listForSourceRecord.bind(
        records.evidenceSpans,
      );
      const readEvidence = jest.spyOn(
        records.evidenceSpans,
        'listForSourceRecord',
      );
      readEvidence.mockImplementationOnce(async sourceId => {
        const result = await evidence(sourceId);
        if (reason === 'replace original') {
          await records.put('source_record', {
            ...source,
            contentHash: 'sha256:' + 'b'.repeat(64),
          });
        } else {
          await database.execute(
            'INSERT INTO source_deletion_tombstones (source_id) VALUES (?)',
            [id],
          );
        }
        return result;
      });
      await expect(
        readMedicalDocumentForDisplay(open, id, selected, owns),
      ).resolves.toBeNull();
      readEvidence.mockClear();
      await expect(
        readMedicalDocumentForDisplay(open, id, selected, owns),
      ).resolves.toBeNull();
      expect(readEvidence).not.toHaveBeenCalled();
    }),
);
