import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  replacedDay,
  second,
  savedRuns,
} from '../../storage/testSupport/replacedDailyReport';
import {
  installRecentSummaryIndex,
  advanceRecentSummaryIndex,
  recentSummaryTable,
  recentSummaryFill,
} from '../../storage/recentSummaryCatalogIndex';
import { readCatalog } from '../catalog';
import { readIndexedRecentSummary } from '../indexedRecentCatalogPrefixes';

test('a stale v7 daily timestamp cache upgrades idempotently without touching saved rows', () =>
  withReopenableDatabase(async f => {
    await replacedDay(f.database);
    await f.database.execute(
      "INSERT OR REPLACE INTO summary_period_policy(summary_id,status) VALUES (?, 'quarantined')",
      [second],
    );
    const before = await savedRuns(f.database);
    // Synthetic older metadata cache only; its wrong computed history flag is the actual v7 behavior.
    await f.database.execute(
      'CREATE TABLE IF NOT EXISTS recent_summary_catalog_v7 (id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, rank TEXT NOT NULL, presentation TEXT, body_ok INTEGER, history_ok INTEGER) WITHOUT ROWID',
    );
    await f.database.execute(
      'CREATE TABLE IF NOT EXISTS recent_summary_catalog_fill_v7 (singleton INTEGER PRIMARY KEY CHECK(singleton=1), after_id TEXT, ready INTEGER NOT NULL CHECK(ready IN (0,1)))',
    );
    await f.database.execute(
      'INSERT OR REPLACE INTO recent_summary_catalog_v7 SELECT id,created_at,created_at,NULL,1,0 FROM symptom_summary_runs WHERE id=?',
      [second],
    );
    await f.database.execute(
      'INSERT OR REPLACE INTO recent_summary_catalog_fill_v7 VALUES (1,NULL,1)',
    );
    await f.database.execute(
      'CREATE TRIGGER IF NOT EXISTS recent_summary_catalog_v7_fixture_update AFTER UPDATE ON symptom_summary_runs BEGIN DELETE FROM recent_summary_catalog_v7 WHERE id=OLD.id; END',
    );
    expect(
      (
        await f.database.execute(
          'SELECT history_ok FROM recent_summary_catalog_v7 WHERE id=?',
          [second],
        )
      ).rows,
    ).toEqual([{ history_ok: 0 }]);
    f.reopen();
    const state = async () => ({
      old: (
        await f.database.execute(
          "SELECT name FROM sqlite_master WHERE name LIKE 'recent_summary_catalog_v7%' OR name='recent_summary_catalog_fill_v7'",
        )
      ).rows,
      new: (
        await f.database.execute(
          `SELECT id,history_ok FROM ${recentSummaryTable} ORDER BY id`,
        )
      ).rows,
      fill: (await f.database.execute(`SELECT * FROM ${recentSummaryFill}`))
        .rows,
    });
    await f.database.transaction(installRecentSummaryIndex);
    await f.database.transaction(async tx => {
      expect(await advanceRecentSummaryIndex(tx, () => true)).toBe(true);
    });
    const once = await state();
    expect(once.old).toEqual([]);
    expect(once.new).toContainEqual({ id: second, history_ok: 1 });
    expect(once.fill).toMatchObject([{ ready: 1 }]);
    let indexed: Awaited<ReturnType<typeof readIndexedRecentSummary>>;
    await f.database.transaction(async tx => {
      const tables = new Set(
        (
          await tx.execute("SELECT name FROM sqlite_master WHERE type='table'")
        ).rows.map(row => row.name),
      );
      indexed = await readIndexedRecentSummary(
        tx,
        tables,
        undefined,
        20,
        () => true,
      );
    });
    expect(indexed!).toContainEqual(
      expect.objectContaining({ id: second, unavailable: 0 }),
    );
    expect(
      await readCatalog(f.database, undefined, true, undefined, 20, {
        useRecentIndexes: false,
      }),
    ).toContainEqual(
      expect.objectContaining({ id: second, unavailable: false }),
    );
    await f.database.transaction(installRecentSummaryIndex);
    expect(await state()).toEqual(once);
    expect(await savedRuns(f.database)).toEqual(before);

    // An explicit local-data clear erases source+cache but preserves the
    // current one-row fill owner; no stale row or missing frontier may return.
    await createRecordRepository(f.database).deleteAllLocalData();
    const cleared = await state();
    expect(cleared).toEqual({
      old: [],
      new: [],
      fill: [{ singleton: 1, after_id: null, ready: 1 }],
    });
    expect(await savedRuns(f.database)).toEqual([]);
    f.reopen();
    expect(await state()).toEqual(cleared);
    await f.database.transaction(async tx => {
      expect(await advanceRecentSummaryIndex(tx, () => true)).toBe(true);
    });
    expect(await state()).toEqual(cleared);
    expect(
      await readCatalog(f.database, undefined, true, undefined, 20),
    ).toEqual([]);
  }));
