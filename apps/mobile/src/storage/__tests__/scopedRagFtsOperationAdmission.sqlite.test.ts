import { executeStockRagFts } from '../scopedRagFts';
import {
  arm,
  check,
  fixture,
} from '../testSupport/scopedMutationWitnessFixture';

test.each([
  'fresh first submission',
  'prior ordinary read',
  'intervening ordinary read',
] as const)(
  'only the exact fresh stock FTS sequence can credit its operation: %s',
  async mode => {
    const f = await fixture();
    try {
      const a = await arm(f.database);
      await f.database.transaction(async tx => {
        if (mode === 'prior ordinary read')
          await tx.execute('SELECT id FROM health_observations');
        await executeStockRagFts(tx, { kind: 'create', id: 987650 });
        await executeStockRagFts(tx, {
          kind: 'insert',
          id: 987650,
          values: ['synthetic', 'lexical'],
        });
        if (mode === 'intervening ordinary read')
          await tx.execute('SELECT id FROM health_observations');
        const result = await executeStockRagFts(tx, {
          kind: 'match',
          id: 987650,
          expression: 'lexical',
          limit: 4,
        });
        expect(result.rows).toEqual([{ chunk_id: 'synthetic' }]);
        await executeStockRagFts(tx, { kind: 'drop', id: 987650 });
      });
      expect(await check(a, f.database)).toBe(
        mode === 'fresh first submission' ? 'current' : 'unavailable',
      );
      expect(
        (
          await f.database.execute(
            "SELECT name FROM sqlite_temp_master WHERE name GLOB 'rag_fts_query_*'",
          )
        ).rows,
      ).toEqual([]);
      await a.witness.dispose();
    } finally {
      f.close();
    }
  },
);
