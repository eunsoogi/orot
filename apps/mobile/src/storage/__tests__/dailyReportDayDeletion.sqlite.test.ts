import '../../../test-support/mocks/conversationExecution';
import { pairRows } from '../../../test-support/pairRows';
import type { SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { listRecentMaterial } from '../../generatedReports/catalog';
import { prepareOtherCatalogRemoval } from '../../generatedReports/otherCatalogExclusions';
import { createDailyReportStorage } from '../dailyReportStorage';
import {
  first,
  replacedDay,
  savedRuns,
  second,
  shown,
} from '../testSupport/replacedDailyReport';
import {
  allowed,
  third,
  otherDay,
  saveAgain,
  savedDays,
  listed,
  find,
  ids,
  runIds,
  remove,
  tablesNaming,
  fences,
} from '../testSupport/savedDailyReportDays';
import {
  leaveUnverified,
  rewriteRun,
} from '../testSupport/unavailableSummaries';

/** The current version as saved, and one that Records lists as unavailable. */
const currentVersions: [string, typeof leaveUnverified][] = [
  ['a readable', async () => {}],
  ['an unavailable', leaveUnverified],
];

test.each(currentVersions)(
  'deleting %s current Daily Summary deletes every version of that day',
  (_name, change) =>
    withReopenableDatabase(async f => {
      const day = await savedDays(f.database);
      // One older version cannot be read either.
      await rewriteRun(f.database, first, '$.modelId', 'synthetic-rewritten');
      await change(f.database, third);
      f.reopen();
      // One version also carries the receipt of the one-time opening.
      await f.database.execute(
        'INSERT INTO older_saved_report_closures_opened_v2 VALUES (?)',
        [first],
      );
      expect(await remove(f.database, await find(f.database, third))).toBe(
        true,
      );
      for (const reopened of [false, true]) {
        if (reopened) f.reopen();
        expect(await runIds(f.database)).toEqual([otherDay]);
        expect(await tablesNaming(f.database, [first, second, third])).toEqual(
          fences,
        );
        expect(ids(await listed(f.database))).toEqual([otherDay]);
        expect(ids(await listRecentMaterial(f.database))).toEqual([otherDay]);
        const store = createDailyReportStorage(f.database);
        expect(
          await store.lookup(day.identity, undefined, 'overview-presentation'),
        ).toMatchObject({ status: 'deleted' });
      }
    }),
);

test.each(currentVersions)(
  'a day generated again after deleting %s current version has only the new one',
  (_name, change) =>
    withReopenableDatabase(async f => {
      const day = await replacedDay(f.database);
      await change(f.database, second);
      expect(await remove(f.database, await find(f.database, second))).toBe(
        true,
      );
      f.reopen();
      expect(await saveAgain(day, f.database, null)).toEqual({
        status: 'saved',
      });
      f.reopen();
      expect(await listed(f.database)).toMatchObject([
        { id: third, unavailable: false },
      ]);
      expect(await runIds(f.database)).toEqual([third]);
      expect(
        (await f.database.execute('SELECT run_id FROM daily_report_revisions'))
          .rows,
      ).toEqual([{ run_id: third }]);
    }),
);

test.each(
  pairRows(currentVersions, [
    'DELETE FROM symptom_summary_runs WHERE id IN',
    'DELETE FROM daily_report_revisions',
    'owner lost',
  ]).map(([[name, change], fault]) => [name, fault, change] as const),
)(
  '%s current version: a deletion that stops at "%s" deletes no version',
  (_name, fault, change) =>
    withReopenableDatabase(async f => {
      await savedDays(f.database);
      await change(f.database, third);
      const contents = async () => [
        await savedRuns(f.database),
        (await f.database.execute('SELECT * FROM daily_report_revisions')).rows,
        (await f.database.execute('SELECT * FROM daily_report_heads')).rows,
      ];
      const before = await contents();
      let owned = true;
      const failing: SqlDatabase = {
        execute: (sql, params) => f.database.execute(sql, params),
        transaction: work =>
          f.database.transaction(tx =>
            work({
              ...tx,
              async execute(sql, params) {
                if (sql.startsWith(fault)) throw new Error('Synthetic failure');
                const result = await tx.execute(sql, params);
                if (
                  fault === 'owner lost' &&
                  sql.startsWith('DELETE FROM daily_report_revisions')
                )
                  owned = false;
                return result;
              },
            }),
          ),
      };
      const run = await prepareOtherCatalogRemoval(
        failing,
        await find(f.database, third),
        { ...allowed, current: () => owned },
      );
      if (fault === 'owner lost') expect(await run!()).toBe(false);
      else await expect(run!()).rejects.toThrow('Synthetic failure');
      f.reopen();
      expect(await contents()).toEqual(before);
    }),
);

test('a result built on an older version goes or stays by the same rule as one built on the current version', () =>
  withReopenableDatabase(async f => {
    await savedDays(f.database);
    for (const parent of [first, third]) {
      await f.database.execute(
        'INSERT INTO symptom_summary_runs VALUES (?, ?, ?, ?)',
        [
          `built-on-${parent}`,
          '2035-01-01T13:00:00Z',
          'fixture',
          JSON.stringify({ inputLineage: 'complete' }),
        ],
      );
      await f.database.execute(
        "INSERT INTO symptom_summary_sources VALUES (?, 'generated_summary', ?)",
        [`built-on-${parent}`, parent],
      );
    }
    expect(await remove(f.database, await find(f.database, third))).toBe(true);
    const kept = await runIds(f.database);
    expect(kept.includes(`built-on-${first}`)).toBe(
      kept.includes(`built-on-${third}`),
    );
  }));

test('deleting one older version of a day with a current one deletes only that version', () =>
  withReopenableDatabase(async f => {
    const day = await savedDays(f.database);
    expect(await remove(f.database, await find(f.database, first))).toBe(true);
    f.reopen();
    expect(await runIds(f.database)).toEqual([otherDay, second, third]);
    expect(await shown(f.database, second)).toContain('Newer text');
    expect(
      await createDailyReportStorage(f.database).lookup(day.identity),
    ).toMatchObject({ status: 'saved', runId: third });
    // The day's later deletion also clears what that one left behind.
    expect(await remove(f.database, await find(f.database, third))).toBe(true);
    expect(await tablesNaming(f.database, [first, second, third])).toEqual(
      fences,
    );
  }));
