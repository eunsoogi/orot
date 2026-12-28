import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  advanceRecentSummaryIndex,
  installRecentSummaryIndex,
} from '../../storage/recentSummaryCatalogIndex';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { visibleSummary } from '../../storage/symptomSummaryQuarantine';
import { savedBodyTime } from '../../storage/savedReportBodyAdmission';
import { readCatalog, readProtectedOrdinaryCatalog } from '../catalog';

const deleted = 'synthetic-pending-symptom';
const id = 'synthetic-reviewed-summary';
const savedAt = '2035-01-01T00:00:00Z';
const other = { id: deleted, kind: 'health_observation' };
const symptom = { id: deleted, kind: 'symptom_entry' };
const memory = (sourceReferences: unknown) =>
  JSON.stringify({
    meta: { provenance: { sourceIds: [deleted], sourceReferences } },
  });

test.each([
  ['bare scalar', ['not JSON'], false],
  ['object-shaped string', [JSON.stringify(other)], false],
  ['unsupported leaves', [1, true, null, []], false],
  ['object container', { other }, false],
  ['nontext matching kind', [{ id: deleted, kind: {} }], false],
  ['actual other kind', [other, 'not JSON'], true],
  ['matching symptom and other kind', [other, symptom], false],
  ['nonmatching source', [{ ...other, id: 'unrelated' }], false],
] as const)(
  'commits a symptom tombstone with reviewed provenance: %s',
  async (_name, references, usable) => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      await createSymptomSummaryStorage(database).prepareRetentionGuards();
      await database.transaction(async tx => {
        await tx.execute(
          'INSERT INTO agent_memory_records (id,record_json) VALUES (?,?)',
          ['reviewed', memory(references)],
        );
        await tx.execute(
          'INSERT INTO symptom_summary_runs (id,created_at,model_name,result_json) VALUES (?,?,?,?)',
          [
            id,
            savedAt,
            'synthetic',
            JSON.stringify({
              id,
              createdAt: savedAt,
              modelName: 'synthetic',
              providerId: 'synthetic',
              modelId: 'synthetic',
              analysis: { hypotheses: [] },
              sources: [],
            }),
          ],
        );
        await tx.execute(
          'INSERT INTO symptom_summary_sources (summary_id,record_kind,record_id) VALUES (?,?,?)',
          [id, 'reviewed_memory', 'reviewed'],
        );
        expect(
          (
            await tx.execute(
              `SELECT (${savedBodyTime('0')}) AS exact_time FROM symptom_summary_runs r WHERE r.id=?`,
              [id],
            )
          ).rows,
        ).toEqual([{ exact_time: 1 }]);
        await installRecentSummaryIndex(tx);
        expect(await advanceRecentSummaryIndex(tx, () => true)).toBe(true);
      });
      await database.transaction(async tx => {
        await tx.execute('INSERT INTO legacy_symptom_deleted (id) VALUES (?)', [
          deleted,
        ]);
        const indexed = await readProtectedOrdinaryCatalog(
          tx,
          undefined,
          undefined,
          21,
        );
        const live = await readCatalog(tx, undefined, true, undefined, 21);
        expect(indexed).toEqual(live);
        // The saved text stays listed; only new use follows the deletion.
        expect(indexed.map(row => row.id)).toEqual([id]);
        const usableIds = async () =>
          (
            await tx.execute(
              `SELECT r.id FROM symptom_summary_runs r WHERE ${visibleSummary}`,
            )
          ).rows.map(row => row.id);
        expect(await usableIds()).toEqual(usable ? [id] : []);
        await tx.execute(
          "UPDATE agent_memory_records SET record_json=? WHERE id='reviewed'",
          [memory(['not JSON'])],
        );
        expect(
          (await readProtectedOrdinaryCatalog(tx)).map(row => row.id),
        ).toEqual([id]);
        expect(await usableIds()).toEqual([]);
      });
      expect(
        (
          await database.execute(
            'SELECT id FROM legacy_symptom_deleted WHERE id=?',
            [deleted],
          )
        ).rows,
      ).toEqual([{ id: deleted }]);
    } finally {
      close();
    }
  },
);
