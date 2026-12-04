import { NativeModules } from 'react-native';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import { prepareMedicalDocumentThumbnailScope } from '../../medicalDocuments/medicalDocumentThumbnailOwnership';
import { photoId } from '../testSupport/importedMedicalDocumentsFixture';

const priorBridge = NativeModules.ConversationExecutionModule;
const firstGeneration = '11223344-0000-4000-8000-000000000001';
const secondGeneration = '11223344-0000-4000-8000-000000000002';

afterEach(() => {
  NativeModules.ConversationExecutionModule = priorBridge;
});

test('a late native generation cannot re-admit a retired visible catalog', async () => {
  const exact: MedicalDocumentSourceRecord = {
    id: photoId,
    sourceKind: 'medical_document',
    title: 'Synthetic photo.png',
    contentHash: 'sha256:' + 'b'.repeat(64),
    ingestedAt: '2035-01-01T00:00:00Z',
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  };
  let finish!: (value: string) => void;
  const read = jest.fn(
    () =>
      new Promise<string>(resolve => {
        finish = resolve;
      }),
  );
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: read,
  };
  let current = true;
  const pending = prepareMedicalDocumentThumbnailScope([exact], () => current);
  current = false;
  finish(firstGeneration);
  await expect(pending).resolves.toBeUndefined();
  read.mockResolvedValue(secondGeneration);
  current = true;
  const fresh = await prepareMedicalDocumentThumbnailScope(
    [exact],
    () => current,
  );
  expect(fresh?.admits(exact)).toBe(true);
  expect(fresh?.admits({ ...exact })).toBe(false);
  current = false;
  expect(fresh?.admits(exact)).toBe(false);
});
