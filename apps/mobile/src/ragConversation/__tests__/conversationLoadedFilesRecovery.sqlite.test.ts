import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createEmptyConversation } from '../conversationEmptySession';
import { createConversationLoadedFiles } from '../conversationLoadedFiles';
import { createConversationRequestSaveRecovery } from '../conversationRequestSaveRecovery';
import { createConversationTurnRetention } from '../conversationTurnRetention';
import { opensLocalFileText } from '../ephemeralLocalFileCitations';
import {
  answer,
  liveFile,
  read,
  savedRow,
  withSessions,
} from '../testSupport/conversationLoadedFilesFixture';

test('a failed save protects only its own file text when another saved turn is deleted', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    const sessionId = 'synthetic-session';
    const createdAt = '2035-01-01T00:00:00.000Z';
    await storage.createSession(sessionId, await storage.currentGeneration());
    const removedFile = liveFile(),
      pendingFile = liveFile();
    const candidate = {
      question: 'Synthetic question?',
      answer: 'Synthetic answer.',
      providerId: 'synthetic',
      modelId: 'synthetic',
      sources: [],
      citations: [],
    };
    await storage.append({
      ...candidate,
      id: 'removed',
      sessionId,
      createdAt,
      status: 'complete',
      attachedFile: removedFile,
    });
    expect(await storage.read('removed')).toMatchObject({ id: 'removed' });

    // The real retention owner holds a candidate after the first storage failure.
    let failFirstWrite = true;
    const pending = createConversationTurnRetention({
      sessionId,
      turnId: 'pending',
      createdAt,
      storage: {
        async append(...args) {
          if (failFirstWrite) {
            failFirstWrite = false;
            throw new Error('Synthetic failed write');
          }
          return storage.append(...args);
        },
      },
    });
    const session = {
      ...createEmptyConversation(1),
      messages: [
        answer(removedFile, 'removed'),
        { ...answer(pendingFile, 'pending'), id: 4 },
      ],
    };
    const recovery = createConversationRequestSaveRecovery(
      jest.fn(),
      () => session,
    );
    const observer = recovery.observer(
      1,
      pending,
      {
        question: candidate.question,
        userMessageId: 3,
        restorePromptToComposer: false,
        saving: false,
        committed: false,
      },
      () => true,
    );
    try {
      await expect(
        observer.onRetentionCandidate!(
          { ...candidate, attachedFile: pendingFile },
          new AbortController().signal,
        ),
      ).rejects.toThrow('Synthetic failed write');
      observer.onRetentionFailure!();
      expect(pending.canRetry()).toBe(true);
      expect(await storage.read('pending')).toBeNull();

      // An actual complete protected read sees the deletion tombstone and neither answer.
      const files = createConversationLoadedFiles();
      const shown = files.keep(withSessions(1, session));
      expect(opensLocalFileText(removedFile)).toBe(true);
      expect(opensLocalFileText(pendingFile)).toBe(true);
      // Use the actual deletion trigger, not just a synthetic tombstone.
      await database.execute(
        'DELETE FROM conversation_artifacts WHERE id = ?',
        ['removed'],
      );
      expect(
        (
          await database.execute(
            'SELECT id FROM conversation_artifacts WHERE id = ?',
            ['removed'],
          )
        ).rows,
      ).toEqual([]);
      expect(
        (
          await database.execute(
            'SELECT id FROM conversation_deleted_artifacts WHERE id = ?',
            ['removed'],
          )
        ).rows,
      ).toEqual([{ id: 'removed' }]);
      expect(
        await storage.readSessionPresentationMany(sessionId, 0, [
          'removed',
          'pending',
        ]),
      ).toEqual([null, null]);
      const gone = files.update(
        shown,
        1,
        { ...read, messages: [], savedHistoryDisplay: [] },
        recovery.awaitsSave,
      );

      // The existing save retry commits the pending row without another model call.
      await recovery.retry(1);
      expect(pending.canRetry()).toBe(false);
      const [committed] = await storage.readSessionPresentationMany(
        sessionId,
        0,
        ['pending'],
      );
      expect(committed).toMatchObject({ id: 'pending', status: 'complete' });
      // A stale metadata-only row is a cache probe, not authority to display a deleted answer.
      const readAgain = files.update(
        gone,
        1,
        {
          ...read,
          savedHistoryDisplay: [savedRow('removed'), savedRow('pending')],
        },
        recovery.awaitsSave,
      );
      const [removed, restored] = readAgain.sessions[0]!.savedHistoryDisplay!;
      expect(removed?.row.kind).toBe('answer');
      expect(restored?.row.kind).toBe('answer');
      if (removed?.row.kind !== 'answer' || restored?.row.kind !== 'answer')
        throw new Error('Expected the synthetic metadata probes.');
      expect(opensLocalFileText(removed.row.attachedFile!)).toBe(false);
      expect(restored.row.attachedFile).toBe(pendingFile);
      expect(opensLocalFileText(restored.row.attachedFile!)).toBe(true);
    } finally {
      recovery.dispose();
    }
  });
});
