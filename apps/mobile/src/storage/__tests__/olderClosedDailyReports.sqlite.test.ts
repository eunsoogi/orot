import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { openSavedSummaryParent } from '../../aiFeatures/integration/openSavedGeneratedParent';
import {
  canRemoveCatalogRow,
  prepareOtherCatalogRemoval,
} from '../../generatedReports/otherCatalogExclusions';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { tapCatalogRow } from '../../generatedReports/retainedReportTap';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { createDailyReportStorage } from '../dailyReportStorage';
import { validateDailyReportArtifact } from '../dailyReportArtifactValidation';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { dailyReportRecoveryFixture } from '../testSupport/dailyReportRecoveryFixture';
import { createManualHistoryRepository } from '@orot/storage';
import { restoreOlderReportFormat } from '../testSupport/olderReportFormat';

const first = 'synthetic-recovery-run';
const second = 'synthetic-second-run';

/** A replaced day without the narrow receipt of #4041, closed by an older build. */
async function replacedDay(database: SqlDatabase) {
  const { candidate } = await dailyReportRecoveryFixture(database);
  const store = createDailyReportStorage(database);
  expect(await store.save(candidate)).toEqual({ status: 'saved' });
  const { report } = candidate.result;
  expect(
    await store.save({
      ...candidate,
      runId: second,
      mode: { kind: 'revise', expectedRunId: first },
      result: {
        ...candidate.result,
        report: {
          ...report,
          observations: report.observations.map(item => ({
            ...item,
            text: 'Newer text',
          })),
        },
      },
    }),
  ).toEqual({ status: 'saved' });
  return { store, identity: candidate.context.identity };
}
async function shown(database: SqlDatabase, id: string) {
  const reader = createGeneratedReportReader(
    database,
    { data: jest.fn(), records: jest.fn() },
    () => true,
  );
  await createSymptomSummaryStorage(database).list();
  const row = (await reader.list()).find(item => item.id === id);
  if (!row) return 'not listed';
  if (row.unavailable) return 'listed as unavailable';
  const opened: GeneratedReportRow[] = [];
  await tapCatalogRow(
    row,
    async () => reader,
    () => true,
    target => {
      opened.push(target);
    },
    () => {},
    () => true,
  );
  if (!opened[0]) return 'not opened';
  const detail = await reader.read(
    opened[0],
    new AbortController().signal,
    undefined,
    undefined,
    true,
  );
  return (
    detail?.dailyReport?.sections.map(section => section.content).join('\n') ??
    'no body'
  );
}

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

test('a run that the current build retires stays closed', () =>
  withReopenableDatabase(async f => {
    const { store } = await replacedDay(f.database);
    expect(await shown(f.database, first)).toContain('Synthetic report');
    await store.invalidate(first);
    expect(await shown(f.database, first)).toBe('listed as unavailable');
  }));
