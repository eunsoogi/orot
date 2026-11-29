import { createRecordRepository } from '@orot/storage';
import type { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { createMedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import type { StagedMedicalDocument } from '../../medicalDocuments/medicalDocumentNativeBridge';

export const name = 'Synthetic same name';
export const fileId = '11111111-1111-4111-8111-111111111111';
export const photoId = '22222222-2222-4222-8222-222222222222';

// Seed both inputs via the real normalized local import transaction.
export async function seedImportedMedicalDocuments(
  database: ReturnType<typeof openOpSqliteFileQueue>['database'],
) {
  const repository = createRecordRepository(database);
  let timestamp = '2035-01-01T00:00:00Z';
  const staged = (
    id: string,
    suffix: string,
    text: string,
  ): StagedMedicalDocument => ({
    id,
    displayName: name,
    contentHash: `sha256:${suffix.repeat(64)}`,
    sections: [
      { id: id + '-excerpt', text, startOffset: 0, endOffset: text.length },
    ],
  });
  const file = staged(fileId, 'a', 'Synthetic file excerpt');
  const photo = staged(photoId, 'b', 'Synthetic photo excerpt');
  const pick = jest.fn(async (source?: 'files' | 'photos') =>
    source === 'files' ? file : photo,
  );
  const service = createMedicalDocumentImportService({
    loadRepository: async () => repository,
    retainedConversationSourceIds: async () => [],
    fileDeletion: {
      reconcile: jest.fn(),
      stage: jest.fn(),
      restore: jest.fn(),
      commit: jest.fn(),
      ensureOriginal: jest.fn(),
      discard: jest.fn(),
    },
    pick,
    now: () => timestamp,
  });
  for (const kind of ['files', 'photos'] as const) {
    const selected = await service.selectDocument(kind);
    if (!selected) throw Error('Synthetic import missing.');
    expect(await service.saveDocument(selected)).toBe('saved');
    timestamp = '2035-01-02T00:00:00Z';
  }
  return { service, pick };
}
