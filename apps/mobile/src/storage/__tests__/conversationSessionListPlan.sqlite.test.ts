import type { SqlValue } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { listConversationSessionPage } from '../conversationSessionPages';
import { settleConversationSessionList } from '../conversationSessionList';
import { readConversationSessionTitles } from '../conversationSessionTitles';
import { seed } from '../../aiFeatures/integration/testSupport/listedHistoryFixture';

type Database = Parameters<typeof listConversationSessionPage>[0];
/** Run a read and return the query plan of every statement it executed. */
async function plans(database: Database, read: (db: Database) => unknown) {
  const statements: [string, SqlValue[]][] = [];
  await read({
    ...database,
    execute: (query: string, params: SqlValue[] = []) => {
      statements.push([query, params]);
      return database.execute(query, params);
    },
  });
  return Promise.all(
    statements.map(async ([query, params]) =>
      (await database.execute(`EXPLAIN QUERY PLAN ${query}`, params)).rows.map(
        row => String(row.detail),
      ),
    ),
  );
}
const scans = (plan: readonly string[]) =>
  plan.filter(detail => detail.startsWith('SCAN '));

// AC 10: one History page reads the activity records by index and never scans
// conversation requests, completions or answers, before and after records settle.
test('one History page reads activity records by index and scans no conversation table', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await seed(database, 5);
    for (const settled of [false, true]) {
      if (settled) while (await settleConversationSessionList(database));
      const first = await listConversationSessionPage(database, undefined, 2);
      for (const plan of await plans(database, db =>
        Promise.all([
          listConversationSessionPage(db, undefined, 2),
          listConversationSessionPage(db, first.nextCursor!, 2),
        ]),
      )) {
        expect(plan.join('\n')).toContain(
          'SCAN l USING COVERING INDEX conversation_session_list_activity',
        );
        for (const scan of scans(plan))
          expect(scan).toMatch(
            /^SCAN (l USING COVERING INDEX conversation_session_list_activity|\(subquery-\d+\))$/u,
          );
        // Pending sessions reach their requests through #4059's index.
        expect(plan.join('\n')).toContain(
          'USING INDEX conversation_requests_session (session_id=?)',
        );
      }
      // Titles read only the listed sessions' rows, by index.
      for (const plan of await plans(database, db =>
        readConversationSessionTitles(db, first.items),
      ))
        for (const scan of scans(plan))
          expect(scan).toMatch(
            /^SCAN (json_each VIRTUAL TABLE INDEX \d+:|cand|ranked|p|\(subquery-\d+\))$/u,
          );
    }
    // History adds one index, which holds only unanswered requests.
    expect(
      (
        await database.execute(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND tbl_name IN ('conversation_requests', 'conversation_completions') ORDER BY name",
        )
      ).rows.map(row => row.name),
    ).toEqual([
      'conversation_completions_message',
      'conversation_completions_session',
      'conversation_requests_session',
      'conversation_requests_unanswered',
    ]);
  });
});
