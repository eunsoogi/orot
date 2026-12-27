import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { backUpAndRestore } from '../../backup/testSupport/plainSqliteBackup';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  conversationTableHashes,
  joinedPages,
  rowName,
  seedJoinedConversations,
  storedRows,
} from '../testSupport/joinedConversationFixture';

test('a restored backup with several conversations reads back every stored row in time order', async () => {
  await withReopenableDatabase(async source => {
    await seedJoinedConversations(source.database);
    const expected = await storedRows(source.database);
    const hashes = await conversationTableHashes(source.database);
    source.disconnect();
    const restored = openSqliteTestDatabase(
      await backUpAndRestore(source.filename),
    );
    try {
      expect(await conversationTableHashes(restored.database)).toEqual(hashes);
      const pages = await joinedPages(
        createConversationArtifactStorage(restored.database),
      );
      expect(pages.flatMap(page => page.items.map(rowName))).toEqual(expected);
      expect(expected).toHaveLength(64);
      // The restored file needed no migration and no backfill for this.
      expect(await conversationTableHashes(restored.database)).toEqual(hashes);
    } finally {
      restored.close();
    }
  });
});
