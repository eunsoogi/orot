import { openConversationToolLoadStore } from '../testSupport/conversationToolLoadFixture';
import {
  readRecordsSavedMaterial,
  seedSyntheticMemory,
} from '../testSupport/localScreenReads';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';

jest.mock('@op-engineering/op-sqlite', () => ({}));

/** The display-only revision stamp: total changes plus schema and data versions. */
const displayStamp = (sql: string) =>
  sql.includes('total_changes()') && sql.includes('pragma_data_version');

// Records first pages publish their committed rows without sampling a
// display-only revision stamp or minting a retained-paint receipt.
test.each(['saved material', 'media'] as const)(
  'the %s first page runs no display-only revision SQL',
  async page => {
    const store = await openConversationToolLoadStore();
    try {
      await seedSyntheticMemory(store);
      const statements: string[] = [];
      store.f.observeWorker(sql => statements.push(sql));
      if (page === 'saved material')
        expect(await readRecordsSavedMaterial(store)).toBe('ready');
      else
        expect(
          (
            await readCommittedRecentSourcePage(
              store.database,
              undefined,
              new AbortController().signal,
            )
          ).map(row => row.id),
        ).toEqual(['synthetic-source-0']);
      expect(statements.filter(displayStamp)).toEqual([]);
    } finally {
      store.f.observeWorker(undefined);
      await store.f.close();
    }
  },
);
