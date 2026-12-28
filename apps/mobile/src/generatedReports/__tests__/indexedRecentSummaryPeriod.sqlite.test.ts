import { localQueryTimestampKey, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import {
  advanceRecentSummaryIndex,
  recentSummaryTable,
  installRecentSummaryIndex,
} from '../../storage/recentSummaryCatalogIndex';
import { visibleSummary } from '../../storage/symptomSummaryQuarantine';
import { readCatalog, readProtectedOrdinaryCatalog } from '../catalog';

import {
  setupRecentCatalogMutationReceipt,
  readRecentCatalogMutationReceipt,
} from '../../storage/recentCatalogMutationReceipt';

const clock = '2031-01-02T16:00:00.000141Z';
test('a symptom deletion in progress stops new use of a period without touching the listed prefix', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  const { database } = fixture;
  const symptomClock = '2031-01-01T00:00:00Z';
  const end = '2031-01-02T00:00:00Z';
  const names = [
    'starts',
    'ends',
    ...Array.from({ length: 100 }, (_, i) => `period-${i}`),
  ];
  const key = localQueryTimestampKey;
  const indexedIds = async () =>
    (
      await database.execute(`SELECT id FROM ${recentSummaryTable} ORDER BY id`)
    ).rows.map(r => r.id);
  // The rule for tools, history and reuse, which the list never applies.
  const usableIds = async (sql: Pick<typeof database, 'execute'>) =>
    (
      await sql.execute(
        `SELECT r.id FROM symptom_summary_runs r WHERE ${visibleSummary} ORDER BY r.id`,
      )
    ).rows.map(r => r.id);
  try {
    await runMigrations(database);
    await createSymptomSummaryStorage(database).prepareRetentionGuards();
    await database.execute(
      'CREATE TABLE recent_summary_catalog_v2(id TEXT PRIMARY KEY)',
    );
    await database.execute(
      "INSERT INTO recent_summary_catalog_v2 VALUES ('stale-only')",
    );
    await database.execute(
      'CREATE TABLE recent_summary_catalog_fill_v2(singleton INTEGER, ready INTEGER)',
    );
    await database.execute(
      'INSERT INTO recent_summary_catalog_fill_v2 VALUES (1,1)',
    );
    await database.transaction(async tx => {
      await tx.execute(
        "INSERT INTO symptom_entries (id,effective_at,recorded_at,ingested_at,payload_json) VALUES ('period-origin',?,?,?,'{}')",
        [symptomClock, symptomClock, symptomClock],
      );
      for (const id of names) {
        const body = JSON.stringify({
          id,
          createdAt: clock,
          modelName: 'f',
          sources: [],
          analysis: { hypotheses: [] },
          modelId: 'f',
          providerId: 'f',
        });
        await tx.execute(
          'INSERT INTO symptom_summary_runs (id,created_at,model_name,result_json) VALUES (?,?,?,?)',
          [id, clock, 'f', body],
        );
        await tx.execute(
          "INSERT INTO symptom_summary_periods VALUES (?,'symptoms',?,?)",
          [
            id,
            key(id === 'ends' ? '2030-12-31T00:00:00Z' : symptomClock),
            key(id === 'ends' ? symptomClock : end),
          ],
        );
      }
    });
    await database.transaction(async tx => {
      await installRecentSummaryIndex(tx);
      await setupRecentCatalogMutationReceipt(tx);
    });
    expect(await indexedIds()).toEqual([]);
    const stock = await readCatalog(database, undefined, true, undefined, 21);
    await database.transaction(async tx => {
      expect(
        await readProtectedOrdinaryCatalog(tx, undefined, undefined, 21),
      ).toEqual(stock);
      expect(await advanceRecentSummaryIndex(tx, () => true)).toBe(false);
      expect(
        await readProtectedOrdinaryCatalog(tx, undefined, undefined, 21),
      ).toEqual(stock);
    });
    await database.transaction(async tx => {
      expect(await advanceRecentSummaryIndex(tx, () => true)).toBe(true);
    });
    expect(await indexedIds()).toHaveLength(names.length);
    await expect(
      database.transaction(async tx => {
        const stamp = await readRecentCatalogMutationReceipt(tx);
        expect(stamp).toBeDefined();
        await tx.execute(
          "INSERT INTO legacy_symptom_deleted VALUES ('period-origin')",
        );
        expect(await readRecentCatalogMutationReceipt(tx)).not.toEqual(stamp);
        expect(
          (
            await readProtectedOrdinaryCatalog(tx, undefined, undefined, 21)
          ).map(row => row.id),
        ).toEqual(stock.map(row => row.id));
        expect(await usableIds(tx)).toEqual(['ends']);
        throw new Error('roll back source and projection');
      }),
    ).rejects.toThrow('roll back source and projection');
    expect(await indexedIds()).toHaveLength(names.length);
    await database.execute(
      "INSERT INTO legacy_symptom_deleted VALUES ('period-origin')",
    );
    expect(await usableIds(database)).toEqual(['ends']);
    expect(await indexedIds()).toHaveLength(names.length);
    let indexed: Awaited<ReturnType<typeof readCatalog>> = [];
    await database.transaction(async tx => {
      indexed = await readProtectedOrdinaryCatalog(
        tx,
        undefined,
        undefined,
        21,
      );
    });
    expect(indexed).toEqual(
      await readCatalog(database, undefined, true, undefined, 21),
    );
    await database.transaction(async tx => {
      const stamp = await readRecentCatalogMutationReceipt(tx);
      expect(stamp).toBeDefined();
      await tx.execute(
        "UPDATE symptom_entries SET effective_at=? WHERE id='period-origin'",
        [end],
      );
      expect(await readRecentCatalogMutationReceipt(tx)).not.toEqual(stamp);
      expect(
        (await readProtectedOrdinaryCatalog(tx, undefined, undefined, 21))
          .length,
      ).toBe(21);
    });
    expect(await usableIds(database)).toHaveLength(names.length);
    await database.execute(
      "UPDATE symptom_entries SET payload_json=? WHERE id='period-origin'",
      [JSON.stringify({ startedAt: symptomClock })],
    );
    expect(await usableIds(database)).toEqual(['ends']);
    expect(await indexedIds()).toHaveLength(names.length);
    await database.execute(
      "DELETE FROM symptom_entries WHERE id='period-origin'",
    );
    expect(await usableIds(database)).toHaveLength(names.length);
    expect(await indexedIds()).toHaveLength(names.length);
    await database.transaction(async tx => {
      const unrelated = '2030-11-01T00:00:00Z';
      await tx.execute(
        "INSERT INTO symptom_entries (id,effective_at,recorded_at,ingested_at,payload_json) VALUES ('other-period',?,?,?,'{}')",
        [unrelated, unrelated, unrelated],
      );
      await tx.execute(
        "INSERT INTO legacy_symptom_deleted VALUES ('other-period')",
      );
      const stamp = await readRecentCatalogMutationReceipt(tx);
      expect(stamp).toBeDefined();
      await tx.execute("DELETE FROM symptom_entries WHERE id='other-period'");
      expect(await readRecentCatalogMutationReceipt(tx)).toEqual(stamp);
    });
  } finally {
    fixture.close();
  }
});
