import { submittedPhoto } from '../../../../test-support/submittedPhoto';
import { installPhotoOriginalBridge } from '../testSupport/conversationNativeFixtures';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationPhotoInputValidator } from '../conversationPhotoInputValidation';

test('requires the real retained request and checks its exact protected original', async () => {
  const { ensure: ensureMedicalDocumentOriginal, restore } =
    installPhotoOriginalBridge();
  const input = submittedPhoto();
  try {
    await withMigratedDatabase(async connection => {
      const storage = createConversationArtifactStorage(connection.database);
      await storage.createSession('session', await storage.currentGeneration());
      await storage.startRequest({
        id: 'request',
        sessionId: 'session',
        sessionVersion: 0,
        question: '',
        createdAt: '2026-11-13T00:00:00.000Z',
        submittedInput: input,
      });
      const validate = createConversationPhotoInputValidator(storage);
      const signal = new AbortController().signal;
      expect(await validate(input, signal)).toBe(true);
      expect(ensureMedicalDocumentOriginal).toHaveBeenCalledWith(
        input.ocr!.source.id,
        input.ocr!.source.id,
        input.ocr!.source.contentHash,
      );
      expect(
        await validate(
          { ...input, ocr: { ...input.ocr!, deletionGeneration: 1 } },
          signal,
        ),
      ).toBe(false);
      ensureMedicalDocumentOriginal.mockRejectedValueOnce(new Error('missing'));
      expect(await validate(input, signal)).toBe(false);
      await storage.invalidateRequestSource(input.ocr!.source.id);
      expect(await validate(input, signal)).toBe(false);
    });
  } finally {
    restore();
  }
});
