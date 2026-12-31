import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { act, waitFor } from '@testing-library/react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { settledTestConnection } from '../../assistantAppearance/testSupport/settledTestConnection';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  aliasProtectedReadEpoch,
  guardedNativeDatabase,
} from '../../storage/protectedReadEpoch';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { bindTranscriptCorrectionVisibility } from '../../storage/transcriptCorrectionVisibility';
import {
  correctSentence,
  saveRecording,
  sentenceSource,
} from '../../storage/testSupport/correctedSentences';
import { subscribeRecentMaterialChanges } from '../../storage/agentMemoryVisibilityEvents';
import { selectedPossibilityBookmark } from '../selectedPossibilityBookmark';
import { holdMockHealthSummaryProtection } from '../testSupport/standaloneHealthSummaryFixture';
import {
  fixture,
  setForegroundFixture,
} from '../testSupport/standalonePossibilityBookmarkFixture';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

test('a second committed correction supersedes the unfinished passive receipt even before a kept state is first shown', async () => {
  const restore = setForegroundFixture();
  holdMockHealthSummaryProtection();
  const scene = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => true,
  });
  try {
    const { f, original } = await fixture(':memory:', false, async stored => {
      await saveRecording(stored);
      return sentenceSource(stored);
    });
    const native = settledTestConnection(f.db);
    const database = guardedNativeDatabase(native, undefined, (work, observe) =>
      native.transactionWithSettlement!(work, observe),
    );
    const storage = createConversationArtifactStorage(database);
    const revision = fingerprint(original);
    const records = bindTranscriptCorrectionVisibility(
      createRecordRepository(database),
      database,
    );
    const signal = new AbortController();
    const committed = jest.fn();
    const stop = subscribeRecentMaterialChanges(committed);
    let enterInitial!: () => void;
    let enterRefresh!: () => void;
    let releaseInitial!: () => void;
    let releaseRefresh!: () => void;
    let deliveredRefresh!: () => void;
    const initialReady = new Promise<void>(resolve => {
      enterInitial = resolve;
    });
    const refreshReady = new Promise<void>(resolve => {
      enterRefresh = resolve;
    });
    const initialHold = new Promise<void>(resolve => {
      releaseInitial = resolve;
    });
    const refreshHold = new Promise<void>(resolve => {
      releaseRefresh = resolve;
    });
    const refreshDelivered = new Promise<void>(resolve => {
      deliveredRefresh = resolve;
    });
    let pinReads = 0;
    const selectedDb: SqlDatabase = {
      async execute(query, values) {
        const result = await database.execute(query, values);
        if (query.includes('SELECT pin.revision')) {
          pinReads++;
          if (pinReads === 1) {
            expect(result.rows[0]?.revision).toBe(revision);
            enterInitial();
            await initialHold;
          } else if (pinReads === 2) {
            expect(result.rows[0]?.revision).toBe(revision);
            enterRefresh();
            await refreshHold;
            deliveredRefresh();
          }
        }
        return result;
      },
      transaction: work => database.transaction(work),
    };
    aliasProtectedReadEpoch(database, selectedDb);
    try {
      expect(
        await storage.bookmarkDiseasePossibilities({
          id: original.id,
          revision,
          current: () => true,
        }),
      ).toBe(true);
      committed.mockClear();
      const opening = selectedPossibilityBookmark(
        selectedDb,
        original.id,
        { revision, sourceChanged: false },
        signal.signal,
        () => true,
      );
      await initialReady;
      await correctSentence({ repository: records }, 1);
      await refreshReady;
      expect(committed).toHaveBeenCalledTimes(1);
      releaseInitial();
      const selected = await opening;
      const kept = selected!.bookmarkStored!;
      expect(kept.getSnapshot()).toBe(false);
      const painted: boolean[] = [];
      const stopKept = kept.subscribe(() => painted.push(kept.getSnapshot()));
      try {
        await act(async () => {
          await correctSentence({ repository: records }, 0);
        });
        expect(committed).toHaveBeenCalledTimes(2);
        expect(
          (
            await database.execute(
              'SELECT id FROM conversation_invalid_summaries WHERE id=?',
              [original.id],
            )
          ).rows,
        ).toEqual([{ id: original.id }]);
        await act(async () => {
          releaseRefresh();
          await refreshDelivered;
        });
        console.log(
          'ACTUAL older completed receipt delivery: kept=%s transitions=%j reads=%d',
          kept.getSnapshot(),
          painted,
          pinReads,
        );
        expect(painted).not.toContain(true);
        expect(kept.getSnapshot()).toBe(false);
        await waitFor(() => expect(pinReads).toBe(3));
        // The current receipt has settled as not kept. A later unrelated
        // committed change must not start an unnecessary fourth lookup.
        await act(async () => {
          await correctSentence({ repository: records }, 1, 2);
        });
        expect(committed).toHaveBeenCalledTimes(3);
        expect(pinReads).toBe(3);
        expect(kept.getSnapshot()).toBe(false);
        expect(painted).not.toContain(true);
      } finally {
        stopKept();
      }
    } finally {
      releaseInitial();
      releaseRefresh();
      signal.abort();
      stop();
      f.close();
    }
  } finally {
    scene.restore();
    restore();
  }
});
