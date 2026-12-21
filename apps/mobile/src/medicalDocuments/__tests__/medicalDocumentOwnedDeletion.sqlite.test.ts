import { openEncryptedStorage } from '@orot/storage';
import {
  createDatabase,
  options,
  sourceRecord,
  evidenceSpan,
  hashA,
  hashB,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { installNativeModule } from '../../../test-support/installNativeModule';
import {
  createOwnedMedicalDocumentDeletion,
  matchesMedicalDocumentWitness,
} from '../medicalDocumentDeletion';
import {
  MedicalDocumentImportError,
  medicalDocumentFileDeletion,
} from '../medicalDocumentNativeBridge';
import type { MedicalDocumentSourceRecord } from '../medicalDocumentImportService';

const locator = {
  kind: 'text_range' as const,
  startOffset: 0,
  endOffset: 10,
};

function makeMedicalDoc(
  id: string,
  hash: typeof hashA,
  title = 'Synthetic report.pdf',
): MedicalDocumentSourceRecord {
  return {
    ...sourceRecord(id, hash),
    sourceKind: 'medical_document',
    title,
  };
}

function mockIncarnationFiles() {
  return {
    stage: jest.fn(async () => undefined),
    restore: jest.fn(async () => undefined),
    commit: jest.fn(async () => undefined),
    stageIncarnation: jest.fn(async () => 'receipt-1'),
    restoreIncarnation: jest.fn(async () => undefined),
    commitIncarnation: jest.fn(async () => undefined),
    reconcile: jest.fn(async () => undefined),
    ensureOriginal: jest.fn(async () => undefined),
    discard: jest.fn(async () => undefined),
  };
}

test('deletes only the witnessed incarnation with one-use receipt commit', async () => {
  const database = createDatabase();
  try {
    const repository = await openEncryptedStorage(options(database));
    const doc = (await repository.sourceRecords.create(
      makeMedicalDoc('doc-owned', hashA),
    )) as MedicalDocumentSourceRecord;
    await repository.evidenceSpans.create(
      evidenceSpan('doc-owned-span', doc.id, locator),
    );
    const files = mockIncarnationFiles();
    const removeOwned = createOwnedMedicalDocumentDeletion({
      repository: async () => repository,
      files,
      removeSource: async (id, expected, verify) => {
        expect(expected).toBe(repository);
        const deleted = await repository.sourceRecords.delete(
          id,
          undefined,
          undefined,
          {
            before: async () => undefined,
            after: async () => undefined,
            verifySource: verify,
          },
        );
        return { sourceDeleted: deleted };
      },
    });
    const result = await removeOwned({
      document: doc,
      expectedRepository: repository,
      owns: () => true,
    });
    expect(result).toEqual({ cleanupPending: false });
    expect(files.stageIncarnation).toHaveBeenCalledWith(
      doc.id,
      hashA,
      expect.any(Function),
    );
    expect(files.commitIncarnation).toHaveBeenCalledWith('receipt-1');
    expect(files.restoreIncarnation).not.toHaveBeenCalled();
    expect(await repository.sourceRecords.get(doc.id)).toBeNull();
    expect(await repository.evidenceSpans.get('doc-owned-span')).toBeNull();
  } finally {
    await database.closeAsync?.();
  }
});

test('rejects replacement under the same UUID before staging or inside SQL transaction', async () => {
  const database = createDatabase();
  try {
    const repository = await openEncryptedStorage(options(database));
    const original = makeMedicalDoc('doc-replaced', hashA, 'Original.pdf');
    await repository.sourceRecords.create(
      makeMedicalDoc('doc-replaced', hashB, 'Restored.pdf'),
    );
    const files = mockIncarnationFiles();
    const removeOwned = createOwnedMedicalDocumentDeletion({
      repository: async () => repository,
      files,
      removeSource: async (id, _expected, verify) => ({
        sourceDeleted: await repository.sourceRecords.delete(
          id,
          undefined,
          undefined,
          {
            before: async () => undefined,
            after: async () => undefined,
            verifySource: verify,
          },
        ),
      }),
    });

    // Replaced before staging: never stages or deletes.
    await expect(
      removeOwned({
        document: original,
        expectedRepository: repository,
        owns: () => true,
      }),
    ).rejects.toMatchObject({ code: 'STALE_DOCUMENT' });
    expect(files.stageIncarnation).not.toHaveBeenCalled();
    expect(await repository.sourceRecords.get(original.id)).toMatchObject({
      contentHash: hashB,
      title: 'Restored.pdf',
    });

    // Replaced between staging and SQL transaction: rolls back SQL and restores receipt.
    const doc2 = (await repository.sourceRecords.create(
      makeMedicalDoc('doc-midflight', hashA, 'Before.pdf'),
    )) as MedicalDocumentSourceRecord;
    files.stageIncarnation.mockImplementationOnce(async () => {
      await repository.sourceRecords.update({
        ...doc2,
        title: 'ReplacedMidflight.pdf',
      });
      return 'receipt-midflight';
    });
    await expect(
      removeOwned({
        document: doc2,
        expectedRepository: repository,
        owns: () => true,
      }),
    ).rejects.toMatchObject({ code: 'STALE_DOCUMENT' });
    expect(files.restoreIncarnation).toHaveBeenCalledWith('receipt-midflight');
    expect(files.commitIncarnation).not.toHaveBeenCalled();
    expect(await repository.sourceRecords.get(doc2.id)).toMatchObject({
      title: 'ReplacedMidflight.pdf',
    });
  } finally {
    await database.closeAsync?.();
  }
});

test('rejects revoked ownership, locked storage, and reports cleanupPending on commit failure', async () => {
  const database = createDatabase();
  try {
    const repository = await openEncryptedStorage(options(database));
    const doc = (await repository.sourceRecords.create(
      makeMedicalDoc('doc-guard', hashA),
    )) as MedicalDocumentSourceRecord;
    const files = mockIncarnationFiles();
    let owned = true;
    const removeOwned = createOwnedMedicalDocumentDeletion({
      repository: async () => repository,
      files,
      removeSource: async (id, _expected, verify) => ({
        sourceDeleted: await repository.sourceRecords.delete(
          id,
          undefined,
          undefined,
          {
            before: async () => undefined,
            after: async () => undefined,
            verifySource: verify,
          },
        ),
      }),
    });

    // Ownership revoked after staging -> restores receipt, leaves DB intact.
    files.stageIncarnation.mockImplementationOnce(async () => {
      owned = false;
      return 'receipt-revoked';
    });
    await expect(
      removeOwned({
        document: doc,
        expectedRepository: repository,
        owns: () => owned,
      }),
    ).rejects.toMatchObject({ code: 'STALE_DOCUMENT' });
    expect(files.restoreIncarnation).toHaveBeenCalledWith('receipt-revoked');
    expect(await repository.sourceRecords.get(doc.id)).toEqual(doc);

    // Locked file storage -> rejects before DB delete.
    owned = true;
    files.stageIncarnation.mockRejectedValueOnce(
      new MedicalDocumentImportError('FILE_PROTECTION_UNAVAILABLE'),
    );
    await expect(
      removeOwned({
        document: doc,
        expectedRepository: repository,
        owns: () => owned,
      }),
    ).rejects.toMatchObject({ code: 'FILE_PROTECTION_UNAVAILABLE' });
    expect(await repository.sourceRecords.get(doc.id)).toEqual(doc);

    // Commit failure after DB delete -> returns cleanupPending: true.
    files.commitIncarnation.mockRejectedValueOnce(
      new MedicalDocumentImportError('CLEANUP_FAILED'),
    );
    const result = await removeOwned({
      document: doc,
      expectedRepository: repository,
      owns: () => true,
    });
    expect(result).toEqual({ cleanupPending: true });
    expect(await repository.sourceRecords.get(doc.id)).toBeNull();
  } finally {
    await database.closeAsync?.();
  }
});

test('native incarnation bridge forwards hash/receipt and preserves STALE_DOCUMENT code', async () => {
  const stageMedicalDocumentIncarnationDeletion = jest
    .fn()
    .mockResolvedValueOnce('receipt-native')
    .mockRejectedValueOnce({ code: 'STALE_DOCUMENT' });
  const restoreMedicalDocumentIncarnationDeletion = jest
    .fn()
    .mockResolvedValue(undefined);
  const commitMedicalDocumentIncarnationDeletion = jest
    .fn()
    .mockResolvedValue(undefined);
  const restore = installNativeModule('MedicalDocumentImportModule', {
    stageMedicalDocumentIncarnationDeletion,
    restoreMedicalDocumentIncarnationDeletion,
    commitMedicalDocumentIncarnationDeletion,
  });
  try {
    expect(
      await medicalDocumentFileDeletion.stageIncarnation!('doc-1', hashA),
    ).toBe('receipt-native');
    await medicalDocumentFileDeletion.restoreIncarnation!('receipt-native');
    await medicalDocumentFileDeletion.commitIncarnation!('receipt-native');
    expect(stageMedicalDocumentIncarnationDeletion).toHaveBeenCalledWith(
      'doc-1',
      hashA,
    );
    expect(restoreMedicalDocumentIncarnationDeletion).toHaveBeenCalledWith(
      'receipt-native',
    );
    expect(commitMedicalDocumentIncarnationDeletion).toHaveBeenCalledWith(
      'receipt-native',
    );
    await expect(
      medicalDocumentFileDeletion.stageIncarnation!('doc-1', hashB),
    ).rejects.toMatchObject({ code: 'STALE_DOCUMENT' });
    expect(
      matchesMedicalDocumentWitness(null, makeMedicalDoc('a', hashA)),
    ).toBe(false);
  } finally {
    restore();
  }
});
