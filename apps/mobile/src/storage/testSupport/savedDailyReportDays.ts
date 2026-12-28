import type { SqlDatabase } from '@orot/storage';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { prepareOtherCatalogRemoval } from '../../generatedReports/otherCatalogExclusions';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { createDailyReportStorage } from '../dailyReportStorage';
import { replacedDay, savedRuns, second } from './replacedDailyReport';
import { dailyReportRecoveryFixture } from './dailyReportRecoveryFixture';

export const third = 'synthetic-third-run';
export const otherDay = 'synthetic-other-day-run';
export const allowed = {
  current: () => true,
  confirmProtected: async () => true,
};

type Day = Awaited<ReturnType<typeof replacedDay>>;

export const saveAgain = (
  { candidate }: Day,
  database: SqlDatabase,
  expectedRunId: string | null,
) =>
  createDailyReportStorage(database).save({
    ...candidate,
    runId: third,
    mode: { kind: 'revise', expectedRunId },
  });

/** Three versions of one day, and one version of another day. */
export async function savedDays(database: SqlDatabase) {
  const day = await replacedDay(database);
  expect(await saveAgain(day, database, second)).toEqual({ status: 'saved' });
  const { candidate } = await dailyReportRecoveryFixture(
    database,
    '2035-01-02',
  );
  const storage = createDailyReportStorage(database);
  // The neighbouring day must be a genuine independently committed result,
  // not a clone with a Jan 1 body underneath a Jan 2 head.
  expect(await storage.save({ ...candidate, runId: otherDay })).toEqual({
    status: 'saved',
  });
  const identity = candidate.context.identity;
  expect(identity.key).not.toBe(day.identity.key);
  expect(
    await storage.lookup(identity, undefined, 'overview-presentation'),
  ).toMatchObject({
    status: 'saved',
    runId: otherDay,
    context: { identity },
    report: { identity, generatedAt: candidate.result.report.generatedAt },
  });
  expect(await storage.lookup(identity)).toMatchObject({
    status: 'saved',
    runId: otherDay,
  });
  return day;
}

/** Leave older versions as the builds did that deleted only the current one. */
export const removeCurrentOnly = (database: SqlDatabase) =>
  database.execute('DELETE FROM symptom_summary_runs WHERE id = ?', [third]);

export const listed = (database: SqlDatabase) =>
  listGeneratedReports(database, undefined, true);
export const find = async (database: SqlDatabase, id: string) =>
  (await listed(database)).find(row => row.id === id)!;
export const ids = (rows: readonly { id: string }[]) =>
  rows.map(row => row.id).sort();
export const runIds = async (database: SqlDatabase) =>
  (await savedRuns(database)).map(row => row.id);
export const remove = async (database: SqlDatabase, row: GeneratedReportRow) =>
  (await prepareOtherCatalogRemoval(database, row, allowed))?.();

/** Every table that still names one of these runs. */
export async function tablesNaming(
  database: SqlDatabase,
  runs: readonly string[],
) {
  const { rows } = await database.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  const found: string[] = [];
  for (const { name } of rows) {
    const table = await database.execute(`SELECT * FROM ${String(name)}`);
    const text = JSON.stringify(table.rows);
    if (runs.some(run => text.includes(run))) found.push(String(name));
  }
  return found.sort();
}
/** Content-free fences: a deleted ID must never be saved or read again. */
export const fences = [
  'conversation_invalid_summaries',
  'generated_summary_catalog_revisions',
];
