import { recentSummaryTable } from '../../storage/recentSummaryCatalogIndex';
import { recentConversationTable } from '../../storage/recentConversationCatalogIndex';
import { recentVisitTable } from '../../storage/recentVisitCatalogIndex';
import { recentManualTable } from '../../storage/recentManualCatalogIndex';
import { readProtectedRecentMaterialPage } from '../certifiedRecentMaterialPage';
import { isWitnessedPage } from '../../routes/recentSavedMaterialPageTypes';
import { seedMixedRecentRecordsDataset } from '../testSupport/recentRecordsIndexedFixture';

test('first page uses constant SQL statements, indexed query plans, no result_json parsing, and <=2x median time at 10,000 items', async () => {
  const counts: Record<number, number> = {};
  const medians: Record<number, number> = {};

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

      const samples: number[] = [];
      for (let round = 0; round < 15; round++) {
        const started = performance.now();
        const page = await readProtectedRecentMaterialPage(
          { database: f.database, isCurrent: () => true },
          undefined,
          { signal: new AbortController().signal, isCurrent: () => true },
        );
        samples.push(performance.now() - started);
        if (isWitnessedPage(page)) page.witness.dispose?.();
      }
      samples.sort((a, b) => a - b);
      medians[size] = samples[Math.floor(samples.length / 2)]!;
    } finally {
      f.close();
    }
  }

  expect(counts[1000]).toBe(counts[100]);
  expect(counts[10000]).toBe(counts[100]);
  expect(medians[10000]!).toBeLessThanOrEqual(medians[100]! * 2);
}, 60000);
