import { localConversationMemoryIdPrefix } from '@orot/storage';
import {
  advanceRecentSummaryIndex,
  recentSummaryTable,
  recentSummaryFill,
} from '../../storage/recentSummaryCatalogIndex';
import { advanceRecentConversationIndex } from '../../storage/recentConversationCatalogIndex';
import { advanceRecentVisitIndex } from '../../storage/recentVisitCatalogIndex';
import { advanceRecentManualIndex } from '../../storage/recentManualCatalogIndex';
import {
  collectAllRecentCatalogPages,
  openCanonicalRecentCatalogFixture,
} from '../testSupport/recentRecordsIndexedFixture';

test('interrupted multi-batch backfill across all four index families resumes with zero duplicates or missing items', async () => {
  const { database, close } = await openCanonicalRecentCatalogFixture();
  try {
    const baseMs = Date.parse('2026-11-22T00:00:00.000Z');
    await database.transaction(async tx => {
      await tx.execute(
        "INSERT INTO conversation_artifact_sessions (id, generation, hidden, version) VALUES ('s1', 0, 0, 1)",
      );
      for (let i = 0; i < 70; i++) {
        const id = String(i).padStart(3, '0');
        const ts = new Date(baseMs + i * 1000).toISOString();
        await tx.execute(
          'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
          [
            `s-${id}`,
            ts,
            'fixture',
            JSON.stringify({
              id: `s-${id}`,
              createdAt: ts,
              providerId: 'fixture',
              modelId: 'fixture',
              sources: [],
              analysis: { hypotheses: [] },
            }),
          ],
        );
        await tx.execute(
          'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
          [
            `c-${id}`,
            's1',
            ts,
            JSON.stringify({
              id: `c-${id}`,
              sessionId: 's1',
              status: 'complete',
              entryIntent: 'possibilities',
              createdAt: ts,
            }),
          ],
        );
        await tx.execute(
          'INSERT INTO visit_questions (id, recorded_at, effective_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
          [
            `v-${id}`,
            ts,
            ts,
            ts,
            JSON.stringify({ id: `v-${id}`, appointmentId: `a-${id}` }),
          ],
        );
        await tx.execute(
          "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES (?, 'note', 0, ?, ?, '{}')",
          [`${localConversationMemoryIdPrefix}${id}`, ts, ts],
        );
      }
      // Reset fill markers to simulate pre-existing rows before backfill.
      for (const [table, fill] of [
        [recentSummaryTable, recentSummaryFill],
        [
          'recent_conversation_catalog_v2',
          'recent_conversation_catalog_fill_v2',
        ],
        ['recent_visit_members_v1', 'recent_visit_catalog_fill_v1'],
        ['recent_manual_catalog_v1', 'recent_manual_catalog_fill_v1'],
      ]) {
        await tx.execute(`DELETE FROM ${table}`);
        await tx.execute(
          `UPDATE ${fill} SET after_id=NULL, ready=0 WHERE singleton=1`,
        );
      }
      await tx.execute('DELETE FROM recent_visit_catalog_v1');
    });

    for (const advance of [
      advanceRecentSummaryIndex,
      advanceRecentConversationIndex,
      advanceRecentVisitIndex,
      advanceRecentManualIndex,
    ]) {
      let ready = false;
      await database.transaction(async tx => {
        ready = await advance(tx, () => true);
      });
      expect(ready).toBe(false);
      await expect(
        database.transaction(async tx => {
          let checks = 0;
          await advance(tx, () => ++checks <= 2);
        }),
      ).rejects.toThrow('owner changed');
      await database.transaction(async tx => {
        ready = await advance(tx, () => true);
      });
      expect(ready).toBe(true);
    }

    const indexed = await collectAllRecentCatalogPages(database, true, 50);
    const stock = await collectAllRecentCatalogPages(database, false, 50);
    expect(indexed).toEqual(stock);
    expect(indexed).toHaveLength(280);
    expect(new Set(indexed.map(row => row.key)).size).toBe(280);
  } finally {
    close();
  }
});
