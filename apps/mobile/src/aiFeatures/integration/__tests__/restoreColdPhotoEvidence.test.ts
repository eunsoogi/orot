import { sourcesOpen } from '../testSupport/sourcesOpen';
import { submittedPhoto } from '../../../../test-support/submittedPhoto';
import { installPhotoOriginalBridge } from '../testSupport/conversationNativeFixtures';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { restoreColdConversationRegistry } from '../restoreColdConversationRegistry';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationPhotoInputValidator } from '../conversationPhotoInputValidation';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerConversationPhotoEvidence } from '../conversationPhotoEvidence';
import { restoreColdPhotoEvidence } from '../restoreColdPhotoEvidence';
import type { AiFeatureLocalData } from '../localData';

// Actual SQLite ownership; original-file bridge is synthetic, never a user's attachment.
test.each([
  'valid',
  'native-missing',
  'generation',
  'section',
  'owner',
] as const)(
  'cold photo readers preserve exact protected ownership: %s',
  async mode => {
    const db = openSqliteTestDatabase(':memory:');

    const { ensure, restore: restoreDocumentImport } =
      installPhotoOriginalBridge();
    const submitted = submittedPhoto();
    try {
      await prepareBorrowedDatabase(db.database);
      const storage = createConversationArtifactStorage(db.database);
      await storage.createSession('session', await storage.currentGeneration());
      await storage.startRequest({
        id: 'request',
        sessionId: 'session',
        sessionVersion: 0,
        question: '',
        createdAt: '2026-11-13T00:00:00.000Z',
        submittedInput: submitted,
      });
      const validate = createConversationPhotoInputValidator(storage);
      const registry = new LocalEvidenceReferenceRegistry();
      const signal = new AbortController().signal;
      const [item] = registerConversationPhotoEvidence({
        submitted,
        registry,
        isCurrent: currentSignal => validate(submitted, currentSignal),
      });
      const destination = new LocalEvidenceReferenceRegistry();
      const reference = registry.resolve(item!)!;
      const source = {
        kind: 'conversation_photo' as const,
        reference,
        requestId: 'request',
        sectionId: mode === 'section' ? 'other' : 'section',
      };
      if (mode === 'native-missing')
        ensure.mockRejectedValue(new Error('missing original'));
      if (mode === 'generation') await storage.removeOwnedSession('session');
      const restore = () =>
        restoreColdPhotoEvidence({
          submitted,
          owner: {
            requestId: mode === 'owner' ? 'other' : 'request',
            sessionId: 'session',
            sessionVersion: 0,
          },
          sources: [source],
          registry: destination,
          signal,
          data: {
            openConversationArtifactStorage: async () => storage,
            validateConversationPhotoInput: validate,
          } as AiFeatureLocalData,
        });
      if (mode !== 'valid') {
        await expect(restore()).rejects.toThrow();
        expect(destination.snapshot().entries).toHaveLength(0);
      } else {
        const restored = await restore();
        expect(destination.resolve(restored[0]!)).toEqual(reference);
        expect(
          (await destination.readSource(restored[0]!, signal)).status,
        ).toBe('available');
        const cold = await restoreColdConversationRegistry({
          snapshot: registry.snapshot(),
          sources: [source],
          signal,
          photo: {
            submitted,
            owner: {
              requestId: 'request',
              sessionId: 'session',
              sessionVersion: 0,
            },
          },
          data: {
            openConversationArtifactStorage: async () => storage,
            validateConversationPhotoInput: validate,
          } as AiFeatureLocalData,
        });
        expect(cold.resolve(item!)).toEqual(reference);
        expect((await cold.readSource(item!, signal)).status).toBe('available');
        await storage.invalidateRequestSource(submitted.ocr!.source.id);
        expect(await sourcesOpen(cold, [item!], signal)).toBe(false);
        expect(await sourcesOpen(destination, restored, signal)).toBe(false);
      }
    } finally {
      restoreDocumentImport();
      db.close();
    }
  },
);
