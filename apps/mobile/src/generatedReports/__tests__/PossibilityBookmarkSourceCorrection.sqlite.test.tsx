import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { act, screen, waitFor } from '@testing-library/react-native';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { createRecordRepository } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { bindTranscriptCorrectionVisibility } from '../../storage/transcriptCorrectionVisibility';
import {
  correctSentence,
  saveRecording,
  sentenceSource,
} from '../../storage/testSupport/correctedSentences';
import { subscribeRecentMaterialChanges } from '../../storage/agentMemoryVisibilityEvents';
import { holdMockHealthSummaryProtection } from '../testSupport/standaloneHealthSummaryFixture';
import {
  fixture,
  mountOriginal,
  action,
  kept,
  narrative,
  setForegroundFixture,
} from '../testSupport/standalonePossibilityBookmarkFixture';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

/** A genuine transcript correction closes only the summaries citing that
 * sentence and publishes the existing owner's committed memory visibility. */
test.each([
  ['inline', false],
  ['pushed', false],
  ['inline', true],
] as const)(
  'a relevant committed correction retires only the kept link display: %s, lock before notice %s',
  async (mode, lockBeforeNotice) => {
    const restore = setForegroundFixture();
    holdMockHealthSummaryProtection();
    let available = true;
    let lockAfterCommit = false;
    const scene = installOverviewNativeSceneFixture({
      protectedDataAvailable: async () => available,
    });
    try {
      const { f, original, reader, database } = await fixture(
        ':memory:',
        true,
        async stored => {
          await saveRecording(stored);
          return sentenceSource(stored);
        },
      );
      const storage = createConversationArtifactStorage(database);
      const stock = createRecordRepository(database);
      const records = bindTranscriptCorrectionVisibility(
        {
          ...stock,
          transcripts: {
            ...stock.transcripts,
            async correct(segmentId, text, correctedAt) {
              const corrected = await stock.transcripts.correct(
                segmentId,
                text,
                correctedAt,
              );
              if (lockAfterCommit) {
                // The real correction has committed. Lock before the existing
                // visibility owner publishes the receipt, not before the write.
                available = false;
                scene.lock();
              }
              return corrected;
            },
          },
        },
        database,
      );
      const committed = jest.fn();
      const stop = subscribeRecentMaterialChanges(committed);
      const marker = async () =>
        (
          await database.execute(
            'SELECT id FROM conversation_invalid_summaries WHERE id=?',
            [original.id],
          )
        ).rows;
      try {
        expect(
          await storage.bookmarkDiseasePossibilities({
            id: original.id,
            revision: fingerprint(original),
            current: () => true,
          }),
        ).toBe(true);
        expect(await marker()).toEqual([]);
        const view = await mountOriginal(mode, reader);
        try {
          expect(
            await screen.findByRole('button', { name: kept }),
          ).toBeDisabled();
          const body = screen.getByText(narrative);
          const read = jest.spyOn(reader, 'read');
          const rawRead = jest.spyOn(f.db, 'execute');
          const pinReads = () =>
            rawRead.mock.calls.filter(([query]) =>
              query.includes('SELECT pin.revision'),
            ).length;
          committed.mockClear();
          await act(async () => {
            await correctSentence({ repository: records }, 1);
          });
          expect(committed).toHaveBeenCalledTimes(1);
          expect(await marker()).toEqual([]);
          expect(
            await screen.findByRole('button', { name: kept }),
          ).toBeDisabled();
          expect(screen.getByText(narrative)).toBeTruthy();

          if (lockBeforeNotice) {
            // The unrelated commit already finished its single passive check.
            await waitFor(() => expect(pinReads()).toBe(1));
            rawRead.mockClear();
            lockAfterCommit = true;
          }
          await act(async () => {
            await correctSentence({ repository: records }, 0);
          });
          expect(committed).toHaveBeenCalledTimes(2);
          if (lockBeforeNotice) {
            expect(pinReads()).toBe(0);
            expect(screen.getByText(narrative)).toBe(body);
            expect(screen.getByRole('button', { name: kept })).toBeDisabled();
            await act(async () => {
              available = true;
              scene.unlock();
            });
          }
          expect(await marker()).toEqual([{ id: original.id }]);
          expect(
            await storage.listSavedGeneratedReportReferences(),
          ).toHaveLength(1);
          expect(await screen.findByText(narrative)).toBeTruthy();
          expect(
            await screen.findByRole('button', { name: action }),
          ).toBeEnabled();
          expect(screen.queryByRole('button', { name: kept })).toBeNull();
          if (mode === 'inline') {
            expect(read).not.toHaveBeenCalled();
            expect(screen.getByText(narrative)).toBe(body);
          } else {
            expect(read).toHaveBeenCalled();
          }
          if (lockBeforeNotice) expect(pinReads()).toBe(1);
          rawRead.mockRestore();
          read.mockRestore();
        } finally {
          await view.unmount();
        }
      } finally {
        stop();
        f.close();
      }
    } finally {
      scene.restore();
      restore();
    }
  },
);
