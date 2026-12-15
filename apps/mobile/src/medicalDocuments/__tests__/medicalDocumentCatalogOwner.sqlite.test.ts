import { createRecordRepository, runMigrations } from '@orot/storage';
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
