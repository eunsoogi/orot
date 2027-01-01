import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { finalizeLegacyHiddenConversations } from '../finalizeLegacyHiddenConversations';
import { createConversationConfirmedPhotoCleanup } from '../../ragConversation/conversationConfirmedPhotoCleanup';

declare const require: (specifier: string) => unknown;
const { existsSync, unlinkSync, writeFileSync } = require('node:fs') as {
  existsSync(path: string): boolean;
  unlinkSync(path: string): void;
  writeFileSync(path: string, content: string): void;
};

test('a legacy malformed attachment key cannot block final deletion or authorize unrelated file removal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-legacy-hidden-'));
  const path = join(root, 'archive.sqlite');
  let connection = openSqliteTestDatabase(path);
  const [owned, shared, catalog] = [1, 2, 3].map(
    index => `12345678-1234-4234-8234-123456789ab${index}`,
  ) as [string, string, string];
  const file = (id: string) => join(root, id + '.jpg');
  const discard = jest.fn(async (id: string) => {
    expect(id).toBe(owned);
    if (existsSync(file(id))) unlinkSync(file(id));
    return true;
  });
  try {
    await prepareBorrowedDatabase(connection.database);
    let storage = createConversationArtifactStorage(connection.database);
    const generation = await storage.currentGeneration();
    for (const session of ['legacy', 'malformed', 'neighbor'])
      await storage.createSession(session, generation);
    for (const [index, [session, id]] of [
      ['legacy', owned],
      ['legacy', shared],
      ['legacy', catalog],
      ['malformed', 'not-a-verified-opaque-file-id'],
      ['neighbor', shared],
    ].entries()) {
      const request = 'turn-' + index;
      await connection.database.execute(
        "INSERT INTO conversation_requests(id,session_id,session_version,question,created_at,status) VALUES (?,?,0,'','2026-11-01','interrupted')",
        [request, session!],
      );
      await connection.database.execute(
        'INSERT INTO conversation_request_sources(request_id,source_id) VALUES (?,?)',
        [request, id!],
      );
    }
    await connection.database.execute(
      "INSERT INTO source_records(id,ingested_at,payload_json) VALUES (?,'2026-11-01','{}')",
      [catalog],
    );
    for (const id of [owned, shared, catalog]) writeFileSync(file(id), 'photo');
    // The actual persisted representation from an earlier app, not a live Undo.
    await connection.database.execute(
      "UPDATE conversation_artifact_sessions SET hidden=1,version=1 WHERE id IN ('legacy','malformed')",
    );
    connection.close();
    connection = openSqliteTestDatabase(path);
    storage = createConversationArtifactStorage(connection.database);
    expect(
      await finalizeLegacyHiddenConversations(connection.database),
    ).toEqual(['legacy', 'malformed']);
    expect(
      (
        await connection.database.execute(
          'SELECT id FROM conversation_artifact_sessions',
        )
      ).rows,
    ).toEqual([{ id: 'neighbor' }]);
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([owned]);
    await createConversationConfirmedPhotoCleanup(
      async () => storage,
      discard,
    )();
    expect(discard.mock.calls).toEqual([[owned]]);
    expect(existsSync(file(owned))).toBe(false);
    expect([shared, catalog].every(id => existsSync(file(id)))).toBe(true);
    connection.close();
    connection = openSqliteTestDatabase(path);
    storage = createConversationArtifactStorage(connection.database);
    expect(
      await finalizeLegacyHiddenConversations(connection.database),
    ).toEqual([]);
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([]);
    expect(
      (
        await connection.database.execute(
          'SELECT id FROM conversation_requests',
        )
      ).rows,
    ).toEqual([{ id: 'turn-4' }]);
  } finally {
    connection.close();
    rmSync(root, { recursive: true, force: true });
  }
});
