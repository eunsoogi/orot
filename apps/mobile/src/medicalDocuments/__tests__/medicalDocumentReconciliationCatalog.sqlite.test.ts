import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { attachReadableRecordList } from '../../storage/readableRecordList';
import { createMedicalDocumentImportService } from '../medicalDocumentImportService';
import {
  canUseMedicalDocumentGeneration,
  currentMedicalDocumentGeneration,
  endMedicalDocumentDeletion,
  startMedicalDocumentDeletion,
} from '../medicalDocumentLifecycle';
import {
  MedicalDocumentImportError,
  type MedicalDocumentFileDeletion,
  type StagedMedicalDocument,
} from '../medicalDocumentNativeBridge';

const savedId = '11111111-1111-4111-8111-111111111111';
const legacyId = '22222222-2222-4222-8222-222222222222';
const archivedId = '33333333-3333-4333-8333-333333333333';
const newId = '44444444-4444-4444-8444-444444444444';
const recordedAt = '2026-10-01T10:00:00.000Z';

async function withSources(
  legacyKind: string | null,
  proof: (fixture: {
    service: ReturnType<typeof createMedicalDocumentImportService>;
    reconcile: jest.Mock;
    pick: jest.Mock;
    retained: jest.Mock;
    owner: jest.Mock;
    records: ReturnType<typeof createRecordRepository>;
  }) => Promise<void>,
  transformPayload: (
    payload: Record<string, unknown>,
  ) => string = JSON.stringify,
  strictListSucceeds = false,
  legacyRowId = legacyId,
) {
  await withMigratedDatabase(async ({ database }) => {
    const records = attachReadableRecordList(
      createRecordRepository(database),
      database,
    );
    await records.put('source_record', {
      id: savedId,
      sourceKind: 'medical_document',
      ingestedAt: recordedAt,
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
    // SQLite can read this owned row, but strict decoding rejects an older field.
    // Only the synthetic audio kind is known not to own a medical document original.
    await database.execute(
      `INSERT INTO source_records (id, recorded_at, ingested_at, payload_json)
       VALUES (?, ?, ?, ?)`,
      [
        legacyRowId,
        recordedAt,
        recordedAt,
        transformPayload({
          id: legacyRowId,
          sourceKind: legacyKind,
          effectiveAt: recordedAt,
          recordedAt,
          ingestedAt: recordedAt,
          provenance: { origin: 'imported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
          legacyField: true,
        }),
      ],
    );
    const strictList = records.list('source_record');
    if (strictListSucceeds) {
      await expect(strictList).resolves.toHaveLength(2);
    } else {
      await expect(strictList).rejects.toThrow('A stored record is invalid.');
    }
    const readPrior = () =>
      database.execute('SELECT * FROM source_records WHERE id IN (?, ?)', [
        savedId,
        legacyRowId,
      ]);
    const before = await readPrior();
    const reconcile = jest.fn().mockResolvedValue(undefined);
    const pick = jest.fn().mockResolvedValue(null);
    const retained = jest.fn().mockResolvedValue([archivedId]);
    const owner = jest.fn().mockReturnValue(true);
    const fileDeletion: jest.Mocked<MedicalDocumentFileDeletion> = {
      reconcile,
      stage: jest.fn(),
      restore: jest.fn(),
      commit: jest.fn(),
      ensureOriginal: jest.fn(),
      discard: jest.fn(),
    };
    const service = createMedicalDocumentImportService({
      loadRepository: async () => records,
      isCurrentRepository: owner,
      retainedConversationSourceIds: retained,
      fileDeletion,
      pick,
    });
    await proof({ service, reconcile, pick, retained, owner, records });
    expect(await readPrior()).toEqual(before);
    expect(fileDeletion.discard).not.toHaveBeenCalled();
  });
}

test.each(['files', 'photos'] as const)(
  'a legacy unrelated recording does not block the %s picker or lose retained owners',
  source =>
    withSources('audio_recording', async ({ service, reconcile, pick }) => {
      const generation = currentMedicalDocumentGeneration();
      await expect(service.selectDocument(source)).resolves.toBeNull();
      expect(reconcile).toHaveBeenCalledWith([savedId, archivedId], generation);
      expect(pick).toHaveBeenCalledWith(source);
      expect(reconcile.mock.invocationCallOrder[0]).toBeLessThan(
        pick.mock.invocationCallOrder[0]!,
      );
    }),
);

test.each(['medical_document', 'unknown', null])(
  'does not allow reconciliation or a picker with an ambiguous %p owner',
  kind =>
    withSources(kind, async ({ service, reconcile, pick }) => {
      await expect(service.selectDocument()).rejects.toThrow();
      expect(reconcile).not.toHaveBeenCalled();
      expect(pick).not.toHaveBeenCalled();
    }),
);

test('does not skip a protected native failure when reading legacy catalog rows', () =>
  withSources('audio_recording', async ({ service, reconcile, pick }) => {
    reconcile.mockRejectedValueOnce(
      new MedicalDocumentImportError('FILE_PROTECTION_UNAVAILABLE'),
    );
    await expect(service.selectDocument()).rejects.toMatchObject({
      code: 'FILE_PROTECTION_UNAVAILABLE',
    });
    expect(pick).not.toHaveBeenCalled();
  }));

test('does not permit a picker after the reconciliation generation retires', () =>
  withSources('audio_recording', async ({ service, reconcile, pick }) => {
    const generation = currentMedicalDocumentGeneration();
    reconcile.mockImplementationOnce(async () => {
      startMedicalDocumentDeletion();
      endMedicalDocumentDeletion();
    });
    await expect(service.selectDocument()).rejects.toMatchObject({
      code: 'IMPORT_FAILED',
    });
    expect(canUseMedicalDocumentGeneration(generation)).toBe(false);
    expect(pick).not.toHaveBeenCalled();
  }));

test.each(['read error', 'owner retirement'])(
  'refuses cleanup after the conversation snapshot reports %s',
  scenario =>
    withSources(
      'audio_recording',
      async ({ service, reconcile, pick, retained, owner }) => {
        retained.mockImplementationOnce(async () => {
          if (scenario === 'read error')
            throw new Error('synthetic snapshot unavailable');
          owner.mockReturnValue(false);
          return [archivedId];
        });
        await expect(service.selectDocument()).rejects.toThrow(
          scenario === 'read error'
            ? 'synthetic snapshot unavailable'
            : 'IMPORT_FAILED',
        );
        expect(reconcile).not.toHaveBeenCalled();
        expect(pick).not.toHaveBeenCalled();
      },
    ),
);

test.each([
  ['mismatched IDs', legacyId, savedId],
  ['non-UUID IDs', 'legacy-recording', 'legacy-recording'],
])('cannot authorize recording cleanup with %s', (_scenario, rowId, jsonId) =>
  withSources(
    'audio_recording',
    async ({ service, reconcile, pick }) => {
      await expect(service.selectDocument()).rejects.toThrow();
      expect(reconcile).not.toHaveBeenCalled();
      expect(pick).not.toHaveBeenCalled();
    },
    payload => JSON.stringify({ ...payload, id: jsonId }),
    false,
    rowId,
  ),
);

test.each([
  [String.raw`"\u0073ourceKind"`, 'medical_document'],
  [String.raw`"\u0069d"`, savedId],
])(
  'blocks cleanup when the persisted row has conflicting %s members',
  (member, value) =>
    withSources(
      'audio_recording',
      async ({ service, reconcile, pick }) => {
        await expect(service.selectDocument()).rejects.toThrow(
          'A document reconciliation source identity is ambiguous.',
        );
        expect(reconcile).not.toHaveBeenCalled();
        expect(pick).not.toHaveBeenCalled();
      },
      payload => {
        delete payload.legacyField;
        return `${JSON.stringify(payload).slice(0, -1)},${member}:${JSON.stringify(value)}}`;
      },
      true,
    ),
);

test('selection and explicit save persist the new source and evidence beside the legacy record', () =>
  withSources('audio_recording', async ({ service, pick, records }) => {
    const excerpt = 'Synthetic document text.';
    const picked: StagedMedicalDocument = {
      id: newId,
      displayName: 'synthetic.txt',
      contentHash: `sha256:${'a'.repeat(64)}`,
      sections: [
        {
          id: '55555555-5555-4555-8555-555555555555',
          text: excerpt,
          startOffset: 0,
          endOffset: excerpt.length,
        },
      ],
    };
    pick.mockResolvedValueOnce(picked);
    await expect(service.selectDocument()).resolves.toEqual(picked);
    await expect(records.sourceRecords.get(newId)).resolves.toBeNull();
    await expect(service.saveDocument(picked)).resolves.toBe('saved');
    await expect(service.getDocument(newId)).resolves.toMatchObject({
      id: newId,
      contentHash: picked.contentHash,
      evidenceSpans: [{ text: excerpt }],
    });
  }));
