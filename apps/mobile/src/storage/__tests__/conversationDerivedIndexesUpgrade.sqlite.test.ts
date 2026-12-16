import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { restoreHistoricalPatternRows } from '../../routes/testSupport/historicalPatternStoredFixture';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import * as sessionList from '../conversationSessionList';
import { recentConversationTable } from '../recentConversationCatalogIndex';

jest.setTimeout(120_000);

const derived = [
  'conversation_artifact_titles',
  'conversation_session_list',
  'conversation_session_list_pending',
  recentConversationTable,
].sort();

// Recent records' first-page index (#4060) and History's activity records
// (#4058) install in the archive setup transaction: an upgrade commits both or neither.
test('an earlier database gets the recent records index and History records in one transaction', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'orot-derived-upgrade-'));
  const path = join(scratch, 'protected.sqlite');
  const connection = openSqliteTestDatabase(path, 'deferred');
  try {
    await restoreHistoricalPatternRows(path);
    const { database } = connection;
    await runMigrations(database);
    const tables = async () =>
      (
        await database.execute(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${derived
            .map(() => '?')
            .join(', ')}) ORDER BY name`,
          derived,
        )
      ).rows.map(row => row.name);
    const cookie = async () =>
      (await database.execute('PRAGMA schema_version')).rows;
    expect(await tables()).toEqual([]);
    const before = await cookie();
    const fail = jest
      .spyOn(sessionList, 'setupConversationSessionList')
      .mockRejectedValueOnce(new Error('interrupted History setup'));
    await expect(
      database.transaction(tx => setupConversationArtifactSchema(tx)),
    ).rejects.toThrow('interrupted History setup');
    expect(fail).toHaveBeenCalledTimes(1);
    // Nothing of either setup was committed.
    expect(await tables()).toEqual([]);
    expect(await cookie()).toEqual(before);
    fail.mockRestore();
    await database.transaction(tx => setupConversationArtifactSchema(tx));
    expect(await tables()).toEqual(derived);
  } finally {
    connection.close();
    rmSync(scratch, { force: true, recursive: true });
  }
});
