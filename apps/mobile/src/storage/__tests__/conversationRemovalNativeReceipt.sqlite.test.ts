import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { createConversationConfirmedPhotoCleanup } from '../../ragConversation/conversationConfirmedPhotoCleanup';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { subscribeConversationVisibility } from '../conversationVisibilityEvents';
import { guardedNativeDatabase } from '../protectedReadEpoch';

test.each(['committed', 'unconfirmed', 'rolled_back'] as const)(
  'a %s deletion receipt with a later error determines the exact removal outcome',
  async settlement => {
    const f = openOpSqliteFileQueue();
    const failure = new Error('Synthetic transaction callback rejected.');
    let armed = false;
    const database = guardedNativeDatabase(
      f.database,
      undefined,
      async (work, observe) => {
        if (!armed) {
          await f.database.transaction(work);
          observe('committed');
          return;
        }
        armed = false;
        if (settlement === 'rolled_back') {
          await expect(
            f.database.transaction(async tx => {
              await work(tx);
              throw failure;
            }),
          ).rejects.toThrow();
          observe('rolled_back');
          throw failure;
        }
        await f.database.transaction(work);
        if (settlement === 'committed') observe('committed');
        throw failure;
      },
    );
    const storage = createConversationArtifactStorage(database);
    const id = '12345678-1234-4234-8234-123456789ab1';
    const discard = jest.fn(async (_id: string) => true);
    const retention = createConversationSessionRetention({
      openStorage: async () => storage,
      retryConfirmedPhotoCleanup: createConversationConfirmedPhotoCleanup(
        async () => storage,
        discard,
      ),
      createId: () => 'unused',
      now: () => '2026-12-31T00:00:00.000Z',
    });
    const store = createConversationSessions({
      retention,
      restoreSession: async () => [],
    });
    const notice = jest.fn();
    const stop = subscribeConversationVisibility(notice);
    try {
      await prepareBorrowedDatabase(database);
      await storage.createSession('owned', await storage.currentGeneration());
      await database.execute(
        "INSERT INTO conversation_requests(id,session_id,session_version,question,created_at,status) VALUES ('turn','owned',0,'','2026-11-01','interrupted')",
      );
      await database.execute(
        "INSERT INTO conversation_request_sources(request_id,source_id) VALUES ('turn',?)",
        [id],
      );
      const selected = store.getSnapshot().activeId;
      await retention.attachExisting(selected, 'owned', 0);
      notice.mockClear();
      armed = true;
      await store.remove(selected);
      expect(armed).toBe(false);
      expect(await storage.activeSessionVersion('owned')).toBe(
        settlement === 'rolled_back' ? 0 : null,
      );
      const remaining = store
        .getSnapshot()
        .sessions.find(row => row.id === selected);
      if (settlement === 'committed') {
        expect(remaining).toBeUndefined();
        expect(notice).toHaveBeenCalledTimes(1);
        expect(notice).toHaveBeenCalledWith(
          'owned',
          'deleted',
          expect.anything(),
        );
        expect(discard.mock.calls).toEqual([[id]]);
        expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([]);
      } else {
        expect(remaining?.deletionError).toBeTruthy();
        expect(notice).not.toHaveBeenCalled();
        expect(discard).not.toHaveBeenCalled();
        expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual(
          settlement === 'unconfirmed' ? [id] : [],
        );
      }
    } finally {
      stop();
      store.dispose();
      await f.close();
    }
  },
);
