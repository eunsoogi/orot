import {
  withMigratedDatabase,
  withReopenableDatabase,
} from '../../../test-support/withMigratedDatabase';
import type { SqlDatabase } from '@orot/storage';
import { conversationJoinedHistoryOption } from '../../aiFeatures/integration/conversationJoinedHistoryOption';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { continuousConversationStorage } from '../continuousConversationStorage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
const at = '2026-11-16T00:00:00.000Z';
const modelA = { providerId: 'synthetic-apple', modelId: 'a' };
const modelB = { providerId: 'synthetic-plan', modelId: 'b' };
const signal = () => new AbortController().signal;
function ownedStorage(database: SqlDatabase) {
  const owned = guardedNativeDatabase(database);
  return createConversationArtifactStorage(owned, owner => owner === owned);
}
async function saveTurn(
  storage: ReturnType<typeof ownedStorage>,
  sessionId: string,
  id: string,
  createdAt: string,
  dialogueOnly = false,
) {
  const question = 'Synthetic question';
  const opening = { callId: 'approved-opening', text: 'Synthetic first' };
  await storage.startRequest({
    id,
    sessionId,
    sessionVersion: 0,
    question,
    createdAt,
  });
  await storage.writeReviewedOpening({
    id,
    sessionId,
    version: 0,
    createdAt,
    opening,
    current: () => true,
    signal: signal(),
  });
  await storage.append({
    id,
    sessionId,
    question,
    createdAt,
    ...modelA,
    status: 'complete',
    answer: 'Synthetic final',
    ...(dialogueOnly
      ? {
          entryIntent: 'possibilities' as const,
          possibilityConversationOnly: true as const,
        }
      : {}),
    sources: [],
  });
  return opening;
}
test.each([false, true])(
  'cold-reopens the exact owner of old dialogue, not the latest unrelated turn (typed: %s)',
  async dialogueOnly => {
    await withReopenableDatabase(async file => {
      const storage = ownedStorage(file.database);
      const a = await storage.continuousSession(modelA, 'first', at, signal());
      const opening = await saveTurn(
        storage,
        a.id,
        'first-turn',
        at,
        dialogueOnly,
      );
      const generation = await storage.currentGeneration();
      await storage.createSession('unrelated', generation);
      await saveTurn(
        storage,
        'unrelated',
        'newer-unrelated',
        '2026-11-17T00:00:00.000Z',
      );
      const b = await storage.continuousSession(modelB, 'second', at, signal());
      file.reopen();
      const reopened = ownedStorage(file.database);
      expect(
        await reopened.continuousSession(modelB, 'unused', at, signal()),
      ).toEqual(b);
      const authority = { id: b.id, version: b.version, generation };
      const readPrior = reopened.readConversationDisplayPredecessor;
      const predecessor = await readPrior(authority, signal());
      expect(predecessor).toEqual({ id: a.id, version: a.version, generation });
      if (!predecessor) throw new Error('Missing exact display predecessor');
      const readDisplay = conversationSavedHistoryDisplayOption(
        async () => reopened,
      );
      const old = await readDisplay(
        predecessor.id,
        predecessor.version,
        signal(),
      );
      expect(old.rows).toMatchObject([
        {
          id: 'first-turn',
          kind: 'answer',
          initialResponse: opening,
          answer: 'Synthetic final',
        },
      ]);
      const readJoined = conversationJoinedHistoryOption(async () => reopened);
      expect((await readJoined(signal())).entries[0]).toMatchObject({
        earlier: true,
        conversation: { id: a.id, version: a.version },
        row: {
          question: 'Synthetic question',
          answer: 'Synthetic final',
          initialResponse: opening,
          ...(dialogueOnly ? { possibilityConversationOnly: true } : {}),
        },
      });
      expect((await readDisplay(b.id, b.version, signal())).rows).toEqual([]);
      for (const stale of [
        { ...authority, id: a.id },
        { ...authority, version: b.version + 1 },
        { ...authority, generation: generation + 1 },
      ])
        expect(await readPrior(stale, signal())).toBeNull();
      expect(await readPrior(authority, AbortSignal.abort(null))).toBeNull();
    });
  },
);
test.each(['version-change', 'delete', 'clear', 'delete-active'] as const)(
  'retires the persisted predecessor when its exact owner changes: %s',
  async reason => {
    await withMigratedDatabase(async file => {
      const storage = ownedStorage(file.database);
      const a = await storage.continuousSession(modelA, 'first', at, signal());
      const b = await storage.continuousSession(modelB, 'second', at, signal());
      const authority = {
        id: b.id,
        version: b.version,
        generation: await storage.currentGeneration(),
      };
      expect(
        await storage.readConversationDisplayPredecessor(authority, signal()),
      ).toMatchObject({ id: a.id });
      if (reason === 'version-change') {
        // Simulate a stale persisted predecessor lease under a newer row version.
        await file.database.execute(
          'UPDATE conversation_artifact_sessions SET version = version + 1 WHERE id = ?',
          [a.id],
        );
        expect(await storage.activeSessionVersion(a.id)).toBe(a.version + 1);
      } else if (reason === 'delete') {
        await storage.deleteSession(a.id);
      } else if (reason === 'delete-active') {
        await storage.removeOwnedSession(b.id, b.version);
      } else {
        await file.database.execute(
          'UPDATE conversation_artifact_generation SET generation = generation + 1 WHERE singleton = 1',
        );
      }
      expect(
        await storage.readConversationDisplayPredecessor(authority, signal()),
      ).toBeNull();
      expect(
        (
          await file.database.execute(
            'SELECT 1 FROM conversation_display_predecessor',
          )
        ).rows,
      ).toEqual([]);
    });
  },
);

test('initial legacy adoption does not invent a predecessor, and deleted pointer is not borrowed', async () => {
  await withMigratedDatabase(async file => {
    const storage = ownedStorage(file.database);
    const generation = await storage.currentGeneration();
    await storage.createSession('legacy', generation);
    await saveTurn(storage, 'legacy', 'legacy-turn', at);
    const a = await storage.continuousSession(modelA, 'unused', at, signal());
    expect(a.id).toBe('legacy');
    expect(
      await storage.readConversationDisplayPredecessor(
        { ...a, generation },
        signal(),
      ),
    ).toBeNull();
    await storage.removeOwnedSession(a.id, a.version);
    const b = await storage.continuousSession(modelB, 'second', at, signal());
    expect(
      await storage.readConversationDisplayPredecessor(
        { ...b, generation },
        signal(),
      ),
    ).toBeNull();
  });
});

test('aborting after the real pointer write rolls the new edge and session back together', async () => {
  await withMigratedDatabase(async file => {
    const storage = ownedStorage(file.database);
    const a = await storage.continuousSession(modelA, 'first', at, signal());
    const b = await storage.continuousSession(modelB, 'second', at, signal());
    const generation = await storage.currentGeneration();
    const abort = new AbortController();
    let afterPointerWrite = false;
    const cancellation = {
      execute: file.database.execute.bind(file.database),
      transaction: (work: Parameters<SqlDatabase['transaction']>[0]) =>
        file.database.transaction(tx =>
          work({
            ...tx,
            async execute(query, values) {
              const result = await tx.execute(query, values);
              if (
                query.startsWith(
                  'INSERT OR REPLACE INTO conversation_active_model',
                )
              ) {
                afterPointerWrite = true;
                abort.abort();
              }
              return result;
            },
          }),
        ),
    } satisfies SqlDatabase;
    const rollover = continuousConversationStorage(
      cancellation,
      async () => {},
    );
    await expect(
      rollover(modelA, 'cancelled-rollover', at, abort.signal),
    ).rejects.toThrow('selection cancelled');
    expect(afterPointerWrite).toBe(true);
    expect(await storage.activeSessionVersion('cancelled-rollover')).toBeNull();
    expect(
      await storage.continuousSession(modelB, 'unused', at, signal()),
    ).toEqual(b);
    expect(
      await storage.readConversationDisplayPredecessor(
        { ...b, generation },
        signal(),
      ),
    ).toMatchObject({ id: a.id });
  });
});
