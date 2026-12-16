import {
  setup,
  date,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { linkedCatalogPatternFixture } from '../../routes/overview/testSupport/linkedCatalogPatternFixture';
import {
  advanceRecentConversationIndex,
  recentConversationTable,
} from '../../storage/recentConversationCatalogIndex';
import { readCatalog, readProtectedOrdinaryCatalog } from '../catalog';

test('indexed saved Pattern obeys exact request ownership and committed deletion', async () => {
  const f = await setup(':memory:');
  try {
    const pattern = linkedCatalogPatternFixture(f.inside);
    await f.save('eligible', pattern);
    await f.save('uncommitted', pattern, false);
    await f.save('ordinary');
    await f.save('second', {
      ...pattern,
      createdAt: new Date(Date.parse(date) + 1000).toISOString(),
    });
    await f.db.transaction(async tx => {
      expect(await advanceRecentConversationIndex(tx, () => true)).toBe(true);
    });
    const read = async () => {
      let result: Awaited<ReturnType<typeof readProtectedOrdinaryCatalog>> = [];
      const sql: string[] = [];
      await f.db.transaction(async tx => {
        result = await readProtectedOrdinaryCatalog({
          execute(query, bindings) {
            if (
              query.includes('catalog_prefix') &&
              query.includes(recentConversationTable)
            )
              sql.push(query);
            return tx.execute(query, bindings);
          },
        });
      });
      expect(sql).toHaveLength(1);
      expect(sql[0]).not.toMatch(/result_json|\.question/);
      return result;
    };
    expect(await read()).toEqual(await readCatalog(f.db, undefined, true));
    expect((await read()).map(row => row.id)).toEqual(['second', 'eligible']);
    await f.db.execute(
      "UPDATE conversation_completions SET message_id='wrong' WHERE request_id='eligible'",
    );
    expect((await read()).map(row => row.id)).toEqual(['second']);
    await f.db.execute(
      "UPDATE conversation_completions SET message_id='eligible' WHERE request_id='eligible'",
    );
    expect((await read()).map(row => row.id)).toEqual(['second', 'eligible']);
    await f.db.execute("DELETE FROM conversation_artifacts WHERE id='second'");
    expect((await read()).map(row => row.id)).toEqual(['eligible']);
  } finally {
    f.close();
  }
});
