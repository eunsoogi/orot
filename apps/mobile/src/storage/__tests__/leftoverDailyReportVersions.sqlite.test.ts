import '../../../test-support/mocks/conversationExecution';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  canRemoveCatalogRow,
  prepareOtherCatalogRemoval,
} from '../../generatedReports/otherCatalogExclusions';
import {
  first,
  replacedDay,
  second,
  shown,
} from '../testSupport/replacedDailyReport';
import {
  third,
  otherDay,
  allowed,
  saveAgain,
  savedDays,
  removeCurrentOnly,
  listed,
  find,
  ids,
  runIds,
  remove,
  tablesNaming,
  fences,
} from '../testSupport/savedDailyReportDays';

test('an older version of a day whose current one is gone stays closed until the person deletes it', () =>
  withReopenableDatabase(async f => {
    await savedDays(f.database);
    await removeCurrentOnly(f.database);
    f.reopen();
    expect(await shown(f.database, first)).toBe('listed as unavailable');
    expect(await shown(f.database, second)).toBe('listed as unavailable');
    expect(await runIds(f.database)).toEqual([otherDay, first, second]);

    const leftover = await find(f.database, first);
    expect(canRemoveCatalogRow(leftover)).toBe(true);
    expect(await remove(f.database, leftover)).toBe(true);
    f.reopen();
    expect(await tablesNaming(f.database, [first])).toEqual(fences);
    // Only the chosen version goes. The other one waits for its own deletion.
    expect(ids(await listed(f.database))).toEqual([otherDay, second]);
    expect(await shown(f.database, second)).toBe('listed as unavailable');
  }));

test('a leftover that is no longer one at the confirmation is not deleted', () =>
  withReopenableDatabase(async f => {
    const day = await replacedDay(f.database);
    await f.database.execute('DELETE FROM symptom_summary_runs WHERE id = ?', [
      second,
    ]);
    const run = await prepareOtherCatalogRemoval(
      f.database,
      await find(f.database, first),
      allowed,
    );
    expect(await saveAgain(day, f.database, null)).toEqual({ status: 'saved' });
    expect(await run!()).toBe(false);
    expect(await runIds(f.database)).toEqual([first, third]);
  }));

test('a closed current version is never offered as an older one', () =>
  withReopenableDatabase(async f => {
    await savedDays(f.database);
    // Only the current version is closed: its text names another save time.
    await f.database.execute(
      "UPDATE symptom_summary_runs SET result_json = json_set(result_json, '$.createdAt', '2034-12-31T00:00:00.000Z') WHERE id = ?",
      [third],
    );
    await f.database.execute(
      "INSERT OR REPLACE INTO summary_period_policy (summary_id, status) VALUES (?, 'quarantined')",
      [third],
    );
    const row = await find(f.database, third);
    expect(row).toMatchObject({ unavailable: true });
    expect(canRemoveCatalogRow(row)).toBe(false);
    expect(
      await prepareOtherCatalogRemoval(
        f.database,
        { ...row, closedOlderVersion: true },
        allowed,
      ),
    ).toBeUndefined();
  }));
