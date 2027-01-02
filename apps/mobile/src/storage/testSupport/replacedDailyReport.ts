import type { SqlDatabase } from '@orot/storage';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { tapCatalogRow } from '../../generatedReports/retainedReportTap';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { invalidateDailyReportRun } from '../dailyReportInvalidation';
import { createDailyReportStorage } from '../dailyReportStorage';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { dailyReportRecoveryFixture } from './dailyReportRecoveryFixture';

export const first = 'synthetic-recovery-run';
export const second = 'synthetic-second-run';

/** A day whose first Daily Summary was replaced, without the narrower receipt
 * that some builds wrote for the replaced one. */
export async function replacedDay(database: SqlDatabase, unproven = false) {
  const { candidate } = await dailyReportRecoveryFixture(database);
  const store = createDailyReportStorage(database);
  expect(await store.save(candidate)).toEqual({ status: 'saved' });
  if (unproven)
    await database.transaction(tx => invalidateDailyReportRun(tx, first));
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
  return { store, candidate, identity: candidate.context.identity };
}
export const savedRuns = async (database: SqlDatabase) =>
  (await database.execute('SELECT * FROM symptom_summary_runs ORDER BY id'))
    .rows;

/** What Records shows for this exact version. */
export async function shown(database: SqlDatabase, id: string) {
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
