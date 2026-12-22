import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import {
  advanceRecentSummaryIndex,
  recentSummaryTable,
  installRecentSummaryIndex,
} from '../../storage/recentSummaryCatalogIndex';
import { readCatalog, readProtectedOrdinaryCatalog } from '../catalog';

const clock = '2031-01-02T16:00:00.000141Z';
const equivalentClock = '2031-01-03T01:00:00.000141+09:00';

test('the protected summary index resumes and preserves exact recent ordering and current withdrawal', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  const { database } = fixture;
  const save = async (id: string, time = clock) => {
    await database.execute(
      'INSERT INTO symptom_summary_runs (id,created_at,model_name,result_json) VALUES (?,?,?,?)',
      [
        id,
        time,
        'fixture',
        JSON.stringify({
          id,
          createdAt: time,
          providerId: 'fixture',
          modelId: 'fixture',
          sources: [],
          analysis: { hypotheses: [] },
        }),
      ],
    );
  };
  const advance = async () => {
    let ready = false;
    await database.transaction(async tx => {
      ready = await advanceRecentSummaryIndex(tx, () => true);
    });
    return ready;
  };
  type Row = Awaited<ReturnType<typeof readCatalog>>[number];
  const indexedPage = async (before?: Pick<Row, 'createdAt' | 'key'>) => {
    let page: Awaited<ReturnType<typeof readCatalog>> = [];
    const summarySql: string[] = [];
    await database.transaction(async tx => {
      page = await readProtectedOrdinaryCatalog(
        {
          execute(sql, args) {
            if (
              sql.includes('catalog_prefix') &&
              sql.includes(recentSummaryTable)
            )
              summarySql.push(sql);
            return tx.execute(sql, args);
          },
        },
        before,
        undefined,
        21,
      );
    });
    return { page, summarySql };
  };
  try {
    await runMigrations(database);
    await createSymptomSummaryStorage(database).prepareRetentionGuards();
    for (let i = 0; i < 132; i++) {
      await save(
        `report-${String(i).padStart(3, '0')}`,
        i % 2 ? clock : equivalentClock,
      );
    }
    await database.transaction(installRecentSummaryIndex);
    expect(await advance()).toBe(false);
    expect((await indexedPage()).summarySql).toEqual([]);
    await database.execute(
      "DELETE FROM symptom_summary_runs WHERE id='report-001'",
    );
    await database.execute(
      "UPDATE symptom_summary_runs SET result_json='malformed' WHERE id='report-100'",
    );
    await save('report-new');
    await expect(
      database.transaction(async tx => {
        let checks = 0;
        await advanceRecentSummaryIndex(tx, () => ++checks <= 3);
      }),
    ).rejects.toThrow('owner changed');
    while (!(await advance())) {
      // Each call owns a fresh transaction like an interrupted app owner.
    }
    const first = await indexedPage();
    expect(first.summarySql).toHaveLength(1);
    expect(first.summarySql[0]).not.toContain('result_json');
    expect(first.page).toEqual(
      await readCatalog(database, undefined, true, undefined, 21),
    );
    expect(first.page[0]?.id).toBe('report-new');
    const before = first.page.at(-1)!;
    expect((await indexedPage(before)).page).toEqual(
      await readCatalog(database, before, true, undefined, 21),
    );
    // Neither a symptom deletion in progress nor an unverified period takes a
    // saved result out of the list.
    await database.execute(
      "INSERT INTO symptom_summary_sources (summary_id,record_kind,record_id) VALUES ('report-new','symptom_entry','typed-legacy-test')",
    );
    await database.execute(
      "INSERT INTO legacy_symptom_deleted VALUES ('typed-legacy-test')",
    );
    expect((await indexedPage()).page).toEqual(first.page);
    await database.execute(
      "INSERT INTO summary_period_policy (summary_id,status) VALUES ('report-new','quarantined') ON CONFLICT(summary_id) DO UPDATE SET status=excluded.status",
    );
    expect((await indexedPage()).page).toEqual(first.page);
    // A row that no longer matches its saved text is withdrawn at once.
    const withdraw = (tx: Pick<typeof database, 'execute'>) =>
      tx.execute(
        "UPDATE symptom_summary_runs SET created_at='2031-01-04T00:00:00Z' WHERE id='report-new'",
      );
    const listed = (rows: readonly Row[]) =>
      rows.some(row => row.id === 'report-new');
    await expect(
      database.transaction(async tx => {
        await withdraw(tx);
        expect(listed(await readProtectedOrdinaryCatalog(tx, undefined))).toBe(
          false,
        );
        throw new Error('synthetic rollback');
      }),
    ).rejects.toThrow('synthetic rollback');
    expect((await indexedPage()).page[0]?.id).toBe('report-new');
    await withdraw(database);
    expect(listed((await indexedPage()).page)).toBe(false);
  } finally {
    fixture.close();
  }
});
