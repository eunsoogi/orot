import '../../../test-support/mocks/conversationExecution';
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
import {
  leaveUnverified,
  rewriteRun,
} from '../testSupport/unavailableSummaries';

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

/** The saved row of the replaced version was rewritten after it was saved. */
async function rewrittenAfterSaving(f: Reopenable) {
  const day = await savedDays(f.database);
  await rewriteRun(f.database, first, '$.modelId', 'synthetic-rewritten-model');
  return day;
}

async function unverifiedWithAnotherSaveTime(f: Reopenable) {
  const day = await savedDays(f.database);
  await leaveUnverified(f.database, first);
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
