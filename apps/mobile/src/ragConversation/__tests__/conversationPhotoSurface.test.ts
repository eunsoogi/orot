import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { medicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { syntheticCheckupDocument } from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { conversationPhotoSurface } from '../conversationPhotoSurface';

test('clearing the shared surface hides and discards each owned photo draft', async () => {
  const surface = conversationPhotoSurface({}, () => 7);
  const discard = jest
    .spyOn(medicalDocumentImportService, 'discardDocument')
    .mockResolvedValue(undefined);
  const select = jest.spyOn(medicalDocumentImportService, 'selectDocument');
  const documents = [
    syntheticCheckupDocument(
      '00000000-0000-4000-8000-000000000007',
      'seven.jpg',
    ),
    syntheticCheckupDocument(
      '00000000-0000-4000-8000-000000000008',
      'eight.jpg',
    ),
  ];
  try {
    for (const [index, document] of documents.entries()) {
      select.mockResolvedValueOnce(document);
      await surface.photoDrafts.select(7 + index);
      expect(surface.photoDrafts.get(7 + index)).toEqual({
        status: 'ready',
        photo: document,
      });
    }
    expect(discard).not.toHaveBeenCalled();
    surface.clear();
    expect(surface.photoDrafts.get(7)).toEqual({ status: 'empty' });
    expect(surface.photoDrafts.get(8)).toEqual({ status: 'empty' });
    // Join the pending cleanup only after proving the original clear hid both drafts.
    await surface.photoDrafts.clear();
    expect(discard).toHaveBeenCalledTimes(documents.length);
    for (const document of documents)
      expect(discard).toHaveBeenCalledWith(document);
  } finally {
    await surface.photoDrafts.clear();
    surface.clear(true);
    jest.restoreAllMocks();
  }
});

test('clearing a live surface retires its direct photo without changing the active owner', () => {
  const surface = conversationPhotoSurface({}, () => 7);
  const { directPhotoDrafts: owner } = surface;
  const retired = jest.fn();
  const unsubscribe = owner.onRetire(retired);
  try {
    owner.replace(7, [syntheticDirectJPEG]);
    expect(owner.read(7)).toEqual([syntheticDirectJPEG]);
    surface.clear();
    expect(owner.read(7)).toBeUndefined();
    expect(retired).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
    surface.clear(true);
  }
});
