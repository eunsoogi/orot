import { NativeModules, Platform } from 'react-native';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import { prepareMedicalDocumentThumbnailScope } from '../../medicalDocuments/medicalDocumentThumbnailOwnership';
import { photoId } from '../testSupport/importedMedicalDocumentsFixture';

const priorBridge = NativeModules.ConversationExecutionModule;
const priorOS = Platform.OS;

afterEach(() => {
  NativeModules.ConversationExecutionModule = priorBridge;
  Platform.OS = priorOS;
});

const exact: MedicalDocumentSourceRecord = {
  id: photoId,
  sourceKind: 'medical_document',
  title: 'Synthetic photo.png',
  contentHash: 'sha256:' + 'b'.repeat(64),
  ingestedAt: '2035-01-01T00:00:00Z',
  provenance: { origin: 'imported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
};

test('a thumbnail scope needs no native protection generation and admits only its catalog', async () => {
  Platform.OS = 'ios';
  const read = jest.fn(async () => '11223344-0000-4000-8000-000000000001');
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: read,
  };
  let current = true;
  const scope = await prepareMedicalDocumentThumbnailScope(
    [exact],
    () => current,
  );
  expect(read).not.toHaveBeenCalled();
  expect(scope?.admits(exact)).toBe(true);
  expect(scope?.admits({ ...exact })).toBe(false);
  current = false;
  expect(scope?.admits(exact)).toBe(false);
});

test('a retired catalog mints no thumbnail scope', async () => {
  Platform.OS = 'ios';
  NativeModules.ConversationExecutionModule = {};
  await expect(
    prepareMedicalDocumentThumbnailScope([exact], () => false),
  ).resolves.toBeUndefined();
  // A missing native protection bridge is not a reason to hide thumbnails.
  const scope = await prepareMedicalDocumentThumbnailScope([exact], () => true);
  expect(scope?.admits(exact)).toBe(true);
});
