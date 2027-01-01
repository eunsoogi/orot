import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationConfirmedPhotoCleanup } from '../../ragConversation/conversationConfirmedPhotoCleanup';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

declare const require: (specifier: string) => unknown;
const { existsSync, unlinkSync, writeFileSync } = require('node:fs') as {
  existsSync(path: string): boolean;
  unlinkSync(path: string): void;
  writeFileSync(path: string, content: string): void;
};

test('deleting the selected conversation removes its durable rows and exclusive photo before a restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-final-conversation-'));
  const path = join(root, 'archive.sqlite');
  let connection = openSqliteTestDatabase(path);
  const storage = createConversationArtifactStorage(connection.database);
  const [owned, shared, catalog] = [1, 2, 3].map(
    index => `12345678-1234-4234-8234-123456789ab${index}`,
  ) as [string, string, string];
  const file = (id: string) => join(root, id + '.jpg');
  const discard = jest.fn(async (id: string) => {
    if (existsSync(file(id))) unlinkSync(file(id));
    return true;
  });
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
  const physicalRows = async () => {
    const { rows } = await connection.database.execute(
      'SELECT id FROM conversation_artifact_sessions ORDER BY id',
    );
    return rows;
  };
  try {
    await prepareBorrowedDatabase(connection.database);
    const generation = await storage.currentGeneration();
    for (const id of ['deleted', 'neighbor'])
      await storage.createSession(id, generation);
    for (const [index, [session, source]] of [
      ['deleted', owned],
      ['deleted', shared],
      ['deleted', catalog],
      ['neighbor', shared],
    ].entries()) {
      const request = 'turn-' + index;
      await connection.database.execute(
        "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES (?, ?, 0, '', '2026-11-01', 'interrupted')",
        [request, session!],
      );
      await connection.database.execute(
        'INSERT INTO conversation_request_sources (request_id, source_id) VALUES (?, ?)',
        [request, source!],
      );
    }
    await connection.database.execute(
      "INSERT INTO source_records (id, ingested_at, payload_json) VALUES (?, '2026-11-01', '{}')",
      [catalog],
    );
    for (const id of [owned, shared, catalog]) writeFileSync(file(id), 'photo');
    const selected = store.getSnapshot().activeId;
    await retention.attachExisting(selected, 'deleted', 0);
    expect(await physicalRows()).toEqual([
      { id: 'deleted' },
      { id: 'neighbor' },
    ]);
    await store.remove(selected);
    expect(store.getSnapshot().sessions.some(row => row.id === selected)).toBe(
      false,
    );
    expect(await physicalRows()).toEqual([{ id: 'neighbor' }]);
    expect(discard.mock.calls).toEqual([[owned]]);
    expect(existsSync(file(owned))).toBe(false);
    expect([shared, catalog].every(id => existsSync(file(id)))).toBe(true);
    store.dispose();
    connection.close();
    connection = openSqliteTestDatabase(path);
    expect(await physicalRows()).toEqual([{ id: 'neighbor' }]);
    expect(
      (
        await connection.database.execute(
          'SELECT id FROM conversation_requests ORDER BY id',
        )
      ).rows,
    ).toEqual([{ id: 'turn-3' }]);
    expect(existsSync(file(owned))).toBe(false);
  } finally {
    store.dispose();
    connection.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a retired archive cannot execute the queued final deletion after its owner changes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-retired-delete-'));
  const original = openSqliteTestDatabase(join(root, 'original.sqlite'));
  const replacement = openSqliteTestDatabase(join(root, 'replacement.sqlite'));
  let current = original.database;
  const a = createConversationArtifactStorage(
    original.database,
    db => current === db,
  );
  const b = createConversationArtifactStorage(
    replacement.database,
    db => current === db,
  );
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  try {
    await prepareBorrowedDatabase(original.database);
    await prepareBorrowedDatabase(replacement.database);
    const generation = await a.currentGeneration();
    await a.createSession('same', generation);
    current = replacement.database;
    expect(await b.currentGeneration()).toBe(generation);
    await b.createSession('same', generation);
    current = original.database;
    const raw = original.database.transaction.bind(original.database);
    original.database.transaction = async work => {
      entered.resolve();
      await gate.promise;
      return raw(work);
    };
    const deleting = a.removeOwnedSession('same', 0, generation);
    await entered.promise;
    current = replacement.database;
    gate.resolve();
    await expect(deleting).rejects.toThrow();
    expect(await b.activeSessionVersion('same')).toBe(0);
    current = original.database;
    expect(await a.activeSessionVersion('same')).toBe(0);
  } finally {
    gate.resolve();
    original.close();
    replacement.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a lost deletion receipt retries the durable photo claim without reviving rows', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-lost-delete-'));
  const connection = openSqliteTestDatabase(join(root, 'archive.sqlite'));
  const storage = createConversationArtifactStorage(connection.database);
  const id = '12345678-1234-4234-8234-123456789ab1';
  const photo = join(root, id + '.jpg');
  const discard = jest.fn(async (_source: string) => {
    unlinkSync(photo);
    return true;
  });
  let first = true;
  const owner = {
    ...storage,
    async removeOwnedSession(
      ...args: Parameters<typeof storage.removeOwnedSession>
    ) {
      const result = await storage.removeOwnedSession(...args);
      if (first) {
        first = false;
        throw new Error('Receipt lost after commit');
      }
      return result;
    },
  };
  const retention = createConversationSessionRetention({
    openStorage: async () => owner,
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
  try {
    await prepareBorrowedDatabase(connection.database);
    await storage.createSession('owned', await storage.currentGeneration());
    await connection.database.execute(
      "INSERT INTO conversation_requests(id,session_id,session_version,question,created_at,status) VALUES ('turn','owned',0,'','2026-11-01','interrupted')",
    );
    await connection.database.execute(
      "INSERT INTO conversation_request_sources(request_id,source_id) VALUES ('turn',?)",
      [id],
    );
    writeFileSync(photo, 'photo');
    const selected = store.getSnapshot().activeId;
    await retention.attachExisting(selected, 'owned', 0);
    await store.remove(selected);
    expect(
      store.getSnapshot().sessions.find(row => row.id === selected)
        ?.deletionError,
    ).toBeTruthy();
    expect(await storage.activeSessionVersion('owned')).toBeNull();
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([id]);
    expect(existsSync(photo)).toBe(true);
    await store.remove(selected);
    expect(store.getSnapshot().sessions.some(row => row.id === selected)).toBe(
      false,
    );
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([]);
    expect(discard.mock.calls).toEqual([[id]]);
    expect(existsSync(photo)).toBe(false);
  } finally {
    store.dispose();
    connection.close();
    rmSync(root, { recursive: true, force: true });
  }
});
