import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { canRemoveCatalogRow } from '../../generatedReports/otherCatalogExclusions';
import { createDailyReportStorage } from '../dailyReportStorage';
import { restoreOlderReportFormat } from '../testSupport/olderReportFormat';
import {
  first,
  replacedDay,
  savedRuns,
  second,
  shown,
} from '../testSupport/replacedDailyReport';
import {
  third,
  saveAgain,
  savedDays,
  find,
  remove,
  tablesNaming,
  fences,
} from '../testSupport/savedDailyReportDays';

type Reopenable = Parameters<Parameters<typeof withReopenableDatabase>[0]>[0];

/** An earlier build closed the replaced version and then lost the current one.
 * The update could not open it, and the person generated the day again. */
async function closedBeforeDayWasGeneratedAgain(f: Reopenable) {
  const day = await replacedDay(f.database);
  await restoreOlderReportFormat(f.database);
  await f.database.execute('DELETE FROM symptom_summary_runs WHERE id = ?', [
    second,
  ]);
  f.reopen();
  expect(await shown(f.database, first)).toBe('listed as unavailable');
  expect(await saveAgain(day, f.database, null)).toEqual({ status: 'saved' });
  return day;
}

const rewrite = (database: SqlDatabase, path: string, value: string) =>
  database.execute(
    'UPDATE symptom_summary_runs SET result_json = json_set(result_json, ?, ?) WHERE id = ?',
    [path, value, first],
  );

/** The saved row of the replaced version was rewritten after it was saved. */
async function rewrittenAfterSaving(f: Reopenable) {
  const day = await savedDays(f.database);
  await rewrite(f.database, '$.modelId', 'synthetic-rewritten-model');
  return day;
}

/** The period could not be verified, and the saved text names another time.
 * The display receipt is there, so only this rule keeps the version closed. */
async function unverifiedWithAnotherSaveTime(f: Reopenable) {
  const day = await savedDays(f.database);
  await rewrite(f.database, '$.createdAt', '2034-12-31T00:00:00.000Z');
  await f.database.execute(
    "INSERT OR REPLACE INTO summary_period_policy (summary_id, status) VALUES (?, 'quarantined')",
    [first],
  );
  await f.database.execute(
    "INSERT INTO saved_report_source_edits VALUES ('generated_summary', ?, 1)",
    [first],
  );
  return day;
}

describe.each([
  [
    'closed before its day was generated again',
    closedBeforeDayWasGeneratedAgain,
  ],
  ['rewritten after saving', rewrittenAfterSaving],
  ['unverified with another save time', unverifiedWithAnotherSaveTime],
])(
  'an older version that was %s, on a day with a current version',
  (_name, prepare) => {
    test('stays closed and is deleted only by the person, without its siblings', () =>
      withReopenableDatabase(async f => {
        const day = await prepare(f);
        const before = await savedRuns(f.database);
        f.reopen();
        // Neither the opening nor the listing deletes or opens it.
        expect(await shown(f.database, first)).toBe('listed as unavailable');
        expect(await savedRuns(f.database)).toEqual(before);

        const row = await find(f.database, first);
        expect(row).toMatchObject({ unavailable: true });
        expect(canRemoveCatalogRow(row)).toBe(true);
        expect(await remove(f.database, row)).toBe(true);
        f.reopen();
        expect(await shown(f.database, first)).toBe('not listed');
        expect(await savedRuns(f.database)).toEqual(
          before.filter(run => run.id !== first),
        );
        // Only the ID stays, which keeps the version from being saved again.
        expect(await tablesNaming(f.database, [first])).toEqual(
          ['daily_report_revisions', ...fences].sort(),
        );
        expect(
          await createDailyReportStorage(f.database).lookup(day.identity),
        ).toMatchObject({ status: 'saved', runId: third });
      }));
  },
);
