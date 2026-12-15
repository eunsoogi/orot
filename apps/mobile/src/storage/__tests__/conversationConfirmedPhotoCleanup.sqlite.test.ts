import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationConfirmedPhotoCleanup } from '../../ragConversation/conversationConfirmedPhotoCleanup';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../ragConversation/conversationSessions';

declare const require: (specifier: string) => unknown;

const { existsSync, unlinkSync, writeFileSync } = require('node:fs') as {
  existsSync(path: string): boolean;
  unlinkSync(path: string): void;
  writeFileSync(path: string, content: string): void;
};

test('retries only confirmed originals after reopen and records only a verified file absence', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-confirmed-photo-'));
  const path = join(root, 'archive.sqlite');
  let connection = openSqliteTestDatabase(path);
  let storage = createConversationArtifactStorage(connection.database);
  const reopen = () => {
    connection.close();
    connection = openSqliteTestDatabase(path);
    storage = createConversationArtifactStorage(connection.database);
  };
  const [owned, shared, catalog, hidden] = [1, 2, 3, 4].map(
    index => `12345678-1234-4234-8234-123456789ab${index}`,
  ) as [string, string, string, string];
  const file = (id: string) => join(root, id + '.jpg');
  const discard = jest.fn(async (id: string) => {
    // This host adapter performs real file IO but stands in for the protected native bridge.
    if (existsSync(file(id))) unlinkSync(file(id));
    return true;
  });
  const start = () =>
    createConversationConfirmedPhotoCleanup(async () => storage, discard);
  try {
    await prepareBorrowedDatabase(connection.database);
    const generation = await storage.currentGeneration();
    for (const session of ['confirmed', 'neighbor', 'hidden']) {
      await storage.createSession(session, generation);
    }
    for (const [index, [session, id]] of [
      ['confirmed', owned],
      ['confirmed', shared],
      ['confirmed', catalog],
      ['neighbor', shared],
      ['hidden', hidden],
    ].entries()) {
      const request = 'turn-' + index;
      await connection.database.execute(
        "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES (?, ?, 0, '', '2026-11-01', 'interrupted')",
        [request, session!],
      );
      await connection.database.execute(
        'INSERT INTO conversation_request_sources (request_id, source_id) VALUES (?, ?)',
        [request, id!],
      );
    }
    await connection.database.execute(
      "INSERT INTO source_records (id, ingested_at, payload_json) VALUES (?, '2026-11-01', '{}')",
      [catalog],
    );
    for (const id of [owned, shared, catalog, hidden])
      writeFileSync(file(id), 'synthetic photo');

    await storage.hideSession('hidden');
    const revision = await storage.hideSession('confirmed');
    await start()();
    expect(discard).not.toHaveBeenCalled();
    expect(
      await storage.finalizeHiddenSession('confirmed', revision!, generation),
    ).toEqual([owned]);
    discard.mockResolvedValueOnce(false);
    await start()();
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([owned]);
    expect(existsSync(file(owned))).toBe(true);

    reopen();
    // Simulate interruption after the native deletion but before recording success.
    discard.mockImplementationOnce(async id => {
      unlinkSync(file(id));
      throw new Error('Receipt lost');
    });
    await start()();
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([owned]);
    expect(existsSync(file(owned))).toBe(false);

    reopen();
    const complete = start();
    await Promise.all([complete(), complete()]);
    expect(discard.mock.calls).toEqual([[owned], [owned], [owned]]);
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([]);
    expect([shared, catalog, hidden].every(id => existsSync(file(id)))).toBe(
      true,
    );
    await expect(
      connection.database.execute(
        "INSERT INTO source_records (id, ingested_at, payload_json) VALUES (?, '2026-11-01', '{}')",
        [owned],
      ),
    ).rejects.toThrow('Conversation attachment was retired');
    expect(await storage.undoHiddenSession('hidden', 1)).toBe(2);
  } finally {
    connection.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([false, true])(
  'a second hide (fails: %s) preserves the first photo until its exact confirmation',
  async failSecondHide => {
    const root = mkdtempSync(join(tmpdir(), 'orot-confirm-authority-'));
    const connection = openSqliteTestDatabase(join(root, 'archive.sqlite'));
    const storage = createConversationArtifactStorage(connection.database);
    const source = '12345678-1234-4234-8234-123456789ab1';
    const photo = join(root, source + '.jpg');
    const discard = jest.fn(async (_id: string) => {
      unlinkSync(photo);
      return true;
    });
    const owner = {
      ...storage,
      async hideSession(id: string, version?: number) {
        if (id === 'second' && failSecondHide) throw new Error('Hide failed');
        return storage.hideSession(id, version);
      },
    };
    const retention = createConversationSessionRetention({
      openStorage: async () => owner,
      retryConfirmedPhotoCleanup: createConversationConfirmedPhotoCleanup(
        async () => storage,
        discard,
      ),
      createId: () => 'unused',
      now: () => '2026-12-03T00:00:00.000Z',
    });
    const store = createConversationSessions({
      retention,
      restoreSession: async () => [],
    });
    try {
      await prepareBorrowedDatabase(connection.database);
      const generation = await storage.currentGeneration();
      for (const session of ['first', 'second'])
        await storage.createSession(session, generation);
      await connection.database.execute(
        "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('turn', 'first', 0, '', '2026-11-01', 'interrupted')",
      );
      await connection.database.execute(
        "INSERT INTO conversation_request_sources (request_id, source_id) VALUES ('turn', ?)",
        [source],
      );
      writeFileSync(photo, 'synthetic photo');
      const first = store.getSnapshot().activeId;
      store.create();
      const second = store.getSnapshot().activeId;
      await retention.attachExisting(first, 'first', 0);
      await retention.attachExisting(second, 'second', 0);

      await store.remove(first);
      const pendingFirst = store.getSnapshot().deleted!;
      expect(pendingFirst.session.id).toBe(first);
      await store.remove(second);
      expect(store.getSnapshot().deleted?.session.id).toBe(
        failSecondHide ? first : second,
      );
      if (failSecondHide) {
        expect(
          store.getSnapshot().sessions.find(row => row.id === second)
            ?.deletionError,
        ).toBeTruthy();
      } else {
        await store.confirmRemove(pendingFirst);
        expect(store.getSnapshot().deleted?.session.id).toBe(second);
        await store.undoRemove();
        expect(store.getSnapshot().deleted).toBe(pendingFirst);
      }
      expect(discard).not.toHaveBeenCalled();
      expect(existsSync(photo)).toBe(true);
      expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([]);

      await store.confirmRemove(pendingFirst);
      expect(discard.mock.calls).toEqual([[source]]);
      expect(existsSync(photo)).toBe(false);
      expect(store.getSnapshot().deleted).toBeNull();
    } finally {
      store.dispose();
      connection.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
