import { recentSummaryTable } from '../../storage/recentSummaryCatalogIndex';
import { recentConversationTable } from '../../storage/recentConversationCatalogIndex';
import { recentVisitTable } from '../../storage/recentVisitCatalogIndex';
import { recentManualTable } from '../../storage/recentManualCatalogIndex';
import { readProtectedRecentMaterialPage } from '../certifiedRecentMaterialPage';
import { isWitnessedPage } from '../../routes/recentSavedMaterialPageTypes';
import { visiblePeriodSummarySources } from '../../storage/symptomSummaryQuarantine';
import { seedMixedRecentRecordsDataset } from '../testSupport/recentRecordsIndexedFixture';

// Lists of ids, the schema, bounded subqueries and symptom deletion markers
// (alias d) may be scanned. Saved records may only be walked by an index.
const savedRecordScan =
  /^SCAN (?!d$|.*(?:USING|VIRTUAL TABLE|sqlite_master|subquery))/u;

test('first page uses constant SQL statements, indexed query plans, no result_json parsing, and the same rows at 10,000 items', async () => {
  const counts: Record<number, number> = {};
  const work: Record<number, unknown[]> = {};

  for (const size of [100, 1000, 10000] as const) {
    const f = await seedMixedRecentRecordsDataset(size);
    try {
      f.setRecording(true);
      const first = await readProtectedRecentMaterialPage(
        { database: f.observed, isCurrent: () => true },
        undefined,
        { signal: new AbortController().signal, isCurrent: () => true },
      );
      f.setRecording(false);
      expect(isWitnessedPage(first)).toBe(true);
      expect(first.kind).toBe('complete');
      if (first.kind === 'complete') {
        expect(first.rows).toHaveLength(20);
        first.witness.dispose?.();
      }
      counts[size] = f.statements.length;

      if (size === 10000) {
        const listQueries = f.statements.filter(s =>
          s.sql.includes('catalog_prefix'),
        );
        expect(listQueries).toHaveLength(4);
        for (const query of listQueries) {
          expect(query.sql).not.toContain('result_json');
          if (!query.sql.includes(recentSummaryTable))
            expect(query.sql).not.toContain('payload_json');
        }
        const planOf = async (predicate: (sql: string) => boolean) => {
          const match = f.statements.find(s => predicate(s.sql));
          expect(match).toBeDefined();
          const res = await f.database.execute(
            'EXPLAIN QUERY PLAN ' + match!.sql,
            [...match!.params],
          );
          return res.rows.map(row => String(row.detail)).join('\n');
        };
        const summaryPlan = await planOf(
          sql =>
            sql.includes('catalog_prefix') && sql.includes(recentSummaryTable),
        );
        expect(summaryPlan).toContain(`${recentSummaryTable}_order`);
        expect(summaryPlan).not.toContain('TEMP B-TREE FOR ORDER BY');
        expect(summaryPlan).not.toMatch(/\bSCAN h\b/);

        const convPlan = await planOf(
          sql =>
            sql.includes('catalog_prefix') &&
            sql.includes(recentConversationTable),
        );
        expect(convPlan).toContain(`${recentConversationTable}_order`);
        expect(convPlan).not.toContain('TEMP B-TREE FOR ORDER BY');

        const manualPlan = await planOf(
          sql =>
            sql.includes('catalog_prefix') && sql.includes(recentManualTable),
        );
        expect(manualPlan).toContain(`${recentManualTable}_order`);
        expect(manualPlan).not.toContain('TEMP B-TREE FOR ORDER BY');

        const visitPlan = await planOf(
          sql =>
            sql.includes('catalog_prefix') && sql.includes(recentVisitTable),
        );
        expect(visitPlan).toContain(`${recentVisitTable}_order`);
        expect(visitPlan).not.toContain('TEMP B-TREE FOR ORDER BY');

        const visitStampPlan = await planOf(sql =>
          sql.includes('FROM main.visit_questions q'),
        );
        expect(visitStampPlan).toContain(
          'visit_questions_recent_appointment_idx',
        );

        const manualStampPlan = await planOf(sql =>
          sql.includes('manual_note_recent_tap_v1'),
        );
        expect(manualStampPlan).not.toContain('manual_history_kind_date_idx');

        const memoryList = f.statements.find(sql =>
          sql.sql.includes('agent_memory_recent_metadata_idx'),
        );
        expect(memoryList?.sql).not.toContain('record_json');
        const memoryPlan = await planOf(sql =>
          sql.includes('agent_memory_recent_metadata_idx'),
        );
        expect(memoryPlan).toContain('agent_memory_recent_metadata_idx');
      }

      // Replay each statement for its plan and rows. Neither depends on how
      // busy the test host is, unlike an elapsed time.
      work[size] = [];
      for (const { sql, params } of f.statements) {
        const plan = await f.database.execute(`EXPLAIN QUERY PLAN ${sql}`, [
          ...params,
        ]);
        const details = plan.rows.map(row => String(row.detail));
        for (const detail of details)
          expect(detail).not.toMatch(savedRecordScan);
        const { rows } = await f.database.execute(sql, [...params]);
        work[size].push({ sql, details, rows: rows.length });
      }
    } finally {
      f.close();
    }
  }

  expect(counts[1000]).toBe(counts[100]);
  expect(counts[10000]).toBe(counts[100]);
  expect(work[10000]).toEqual(work[1000]);
}, 60000);

// The SQLite in the app (3.53.4) reorders a plain join here and scans every
// symptom entry for each summary. Node's older SQLite does not, so its query
// plan cannot show the difference; the fixed join order is checked instead.
test('the symptom deletion check starts from deletion markers in every SQLite version', () => {
  expect(visiblePeriodSummarySources).toMatch(
    /FROM symptom_summary_periods p\s+CROSS JOIN legacy_symptom_deleted d\s+CROSS JOIN symptom_entries h ON h\.id=d\.id/u,
  );
});
