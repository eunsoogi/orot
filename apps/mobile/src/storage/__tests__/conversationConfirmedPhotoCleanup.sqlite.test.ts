import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationConfirmedPhotoCleanup } from '../../ragConversation/conversationConfirmedPhotoCleanup';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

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
    await runMigrations(connection.database);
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
