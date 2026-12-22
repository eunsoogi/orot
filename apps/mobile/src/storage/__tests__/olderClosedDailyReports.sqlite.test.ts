import '../../../test-support/mocks/conversationExecution';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { openSavedSummaryParent } from '../../aiFeatures/integration/openSavedGeneratedParent';
import {
  canRemoveCatalogRow,
  prepareOtherCatalogRemoval,
} from '../../generatedReports/otherCatalogExclusions';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { createDailyReportStorage } from '../dailyReportStorage';
import { validateDailyReportArtifact } from '../dailyReportArtifactValidation';
import { restoreOlderReportFormat } from '../testSupport/olderReportFormat';
import {
  first,
  replacedDay,
  savedRuns,
  second,
  shown,
} from '../testSupport/replacedDailyReport';

test('a replaced Daily Summary that an earlier build closed opens its own text, not the newer one', () =>
  withReopenableDatabase(async f => {
    await replacedDay(f.database);
    await restoreOlderReportFormat(f.database);
    f.reopen();
    const body = await shown(f.database, first);
    expect(body).toContain('Synthetic report');
    expect(body).not.toContain('Newer text');
    expect(await openSavedSummaryParent(f.database, first)).toMatchObject({
      status: 'available',
    });
    await f.database.transaction(async tx =>
      expect(
        await validateDailyReportArtifact(
          tx,
          first,
          createManualHistoryRepository(f.database),
        ),
      ).toBeNull(),
    );
  }));

test('a Daily Summary that an earlier build closed right after saving opens', () =>
  withReopenableDatabase(async f => {
    const { store } = await replacedDay(f.database);
    await store.invalidate(second);
    await restoreOlderReportFormat(f.database);
    f.reopen();
    expect(await shown(f.database, second)).toContain('Newer text');
  }));

test('a day whose current Daily Summary is gone keeps its older versions closed', () =>
  withReopenableDatabase(async f => {
    await replacedDay(f.database);
    await restoreOlderReportFormat(f.database);
    await f.database.execute('DELETE FROM symptom_summary_runs WHERE id = ?', [
      second,
    ]);
    const { rows } = await f.database.execute(
      'SELECT active_run_id, deleted FROM daily_report_heads',
    );
    expect(rows).toEqual([{ active_run_id: null, deleted: 1 }]);
    f.reopen();
    expect(await shown(f.database, second)).toBe('not listed');
    expect(await shown(f.database, first)).toBe('listed as unavailable');
  }));

test('deleting the current version of a day leaves its older text on the device, closed', () =>
  withReopenableDatabase(async f => {
    await replacedDay(f.database);
    const reader = createGeneratedReportReader(
      f.database,
      { data: jest.fn(), records: jest.fn() },
      () => true,
    );
    const find = async (id: string) =>
      (await reader.list()).find(row => row.id === id)!;
    const remove = await prepareOtherCatalogRemoval(
      f.database,
      await find(second),
      { current: () => true, confirmProtected: async () => true },
    );
    expect(await remove?.()).toBe(true);
    const older = await find(first);
    expect(older).toMatchObject({ unavailable: true });
    // The list offers no way to delete a closed row.
    expect(canRemoveCatalogRow(older)).toBe(false);
    const { rows } = await f.database.execute(
      'SELECT id, result_json FROM symptom_summary_runs',
    );
    expect(rows).toEqual([
      { id: first, result_json: expect.stringContaining('Synthetic report') },
    ]);
  }));

test.each([
  ['before it was replaced', true],
  ['after it was replaced', false],
])(
  'a version whose photo or meal could not be proven right after saving stays readable: closed %s',
  (_when, early) =>
    withReopenableDatabase(async f => {
      const { store, identity } = await replacedDay(f.database, early);
      if (!early) await store.invalidate(first);
      const saved = await savedRuns(f.database);
      f.reopen();
      expect(await shown(f.database, first)).toContain('Synthetic report');
      expect(await openSavedSummaryParent(f.database, first)).toMatchObject({
        status: 'available',
      });
      // The current version of the day is a separate result.
      expect(
        await createDailyReportStorage(f.database).lookup(identity),
      ).toMatchObject({ status: 'saved', runId: second });
      expect(await savedRuns(f.database)).toEqual(saved);
    }),
);

test('a current version that could not be proven shows its text and serves nothing new', () =>
  withReopenableDatabase(async f => {
    const { store, identity } = await replacedDay(f.database);
    await store.invalidate(second);
    f.reopen();
    const reopened = createDailyReportStorage(f.database);
    expect(await shown(f.database, second)).toContain('Newer text');
    expect(
      await reopened.lookup(identity, undefined, 'overview-presentation'),
    ).toMatchObject({ status: 'saved', runId: second });
    expect(await reopened.lookup(identity)).toMatchObject({ status: 'stale' });
    await f.database.transaction(async tx =>
      expect(
        await validateDailyReportArtifact(
          tx,
          second,
          createManualHistoryRepository(f.database),
        ),
      ).toBeNull(),
    );
  }));

/** Close `id` as the builds did that rewrote its marker, on a database that
 * the first version of the one-time opening had already handled. */
async function retireInPriorBuild(database: SqlDatabase, id: string) {
  await database.execute(
    'INSERT INTO conversation_invalid_summaries (id) SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries WHERE id = ?1)',
    [id],
  );
  await database.execute(
    'DELETE FROM saved_report_source_edits WHERE report_id = ?',
    [id],
  );
  await database.execute('DROP TABLE older_saved_report_closures_opened_v2');
  await database.execute(
    'CREATE TABLE older_saved_report_closures_opened (summary_id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID',
  );
}

test('a version that the build before closed opens once, and nothing is written again', () =>
  withReopenableDatabase(async f => {
    await replacedDay(f.database);
    await retireInPriorBuild(f.database, first);
    f.reopen();
    expect(await shown(f.database, first)).toContain('Synthetic report');
    const state = async () => [
      (
        await f.database.execute(
          'SELECT type, name, sql FROM sqlite_master ORDER BY type, name',
        )
      ).rows,
      (
        await f.database.execute(
          'SELECT * FROM saved_report_source_edits ORDER BY report_id',
        )
      ).rows,
      (await f.database.execute('PRAGMA schema_version')).rows,
    ];
    const once = await state();
    f.reopen();
    expect(await shown(f.database, first)).toContain('Synthetic report');
    expect(await state()).toEqual(once);
  }));

test('the build before did not say why it closed a deleted day, so its older version stays closed', () =>
  withReopenableDatabase(async f => {
    await replacedDay(f.database);
    await retireInPriorBuild(f.database, first);
    await f.database.execute('DELETE FROM symptom_summary_runs WHERE id = ?', [
      second,
    ]);
    f.reopen();
    expect(await shown(f.database, first)).toBe('listed as unavailable');
  }));
