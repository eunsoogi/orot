import type { SqlDatabase } from '@orot/storage';
import { isSettingsOnlyExecutionConsent } from '../agent/execution/settingsOnlyExecutionConsent';
import type { PendingCarriedReport } from '../storage/carriedSummaryStore';
import type { CarriedSummaryPorts } from './writeCarriedSummary';

/** Loaded with the first report, so opening Conversation does not wait for it.
 * Host tests supply the modules, because they run without dynamic import. */
export const carriedSummaryModules = {
  store: () => import('../storage/carriedSummaryStore'),
  writer: () => import('./writeCarriedSummary'),
};

/** Present only while the app is in front. */
let front: CarriedSummaryPorts | undefined;
const running = new Set<SqlDatabase>();
/** Databases with a report whose request could not start yet. */
const waiting = new Set<SqlDatabase>();
/** Reports that already had their request in this process. */
const attempted = new WeakMap<SqlDatabase, Set<string>>();

const key = ({ kind, id, revision }: PendingCarriedReport) =>
  JSON.stringify([kind, id, revision]);

/** One request for every report that waits. It starts only for a report that
 * had none yet, so a request that failed is not sent again. */
async function run(database: SqlDatabase): Promise<void> {
  waiting.add(database);
  if (!front || running.has(database)) return;
  running.add(database);
  try {
    while (front && waiting.delete(database)) {
      const { readPendingCarriedReports } = await carriedSummaryModules.store();
      const { writeCarriedSummary } = await carriedSummaryModules.writer();
      const pending = await readPendingCarriedReports(database);
      const done = attempted.get(database) ?? new Set<string>();
      attempted.set(database, done);
      if (pending.every(report => done.has(key(report)))) continue;
      // The app may have left while the reports were read.
      if (!front) {
        waiting.add(database);
        break;
      }
      for (const report of pending) done.add(key(report));
      await writeCarriedSummary(
        database,
        pending,
        front,
        new AbortController().signal,
      ).catch(() => false);
    }
  } catch {
    // The report is saved and shown whatever happens here.
  } finally {
    running.delete(database);
  }
}

/** Call this once a report is saved for good. The note that it waits is stored
 * first, so its material reaches the next summary even if the process ends.
 * It never fails the report and does not wait for the request. */
export async function carriedReportSaved(
  database: SqlDatabase,
  report: Pick<PendingCarriedReport, 'kind' | 'id' | 'revision'>,
): Promise<void> {
  try {
    const { noteCarriedReport } = await carriedSummaryModules.store();
    await noteCarriedReport(database, report, new Date().toISOString());
  } catch {
    return;
  }
  setTimeout(() => {
    run(database);
  }, 0);
}

/** The app is in front with this permission reader. Reports that were saved
 * meanwhile send their one request now. Returns the function that ends it. */
export function openCarriedSummaryRuns(ports: CarriedSummaryPorts) {
  // A reader that could open a question must not be used here.
  if (!isSettingsOnlyExecutionConsent(ports.consent)) return () => {};
  front = ports;
  for (const database of waiting) run(database);
  return () => {
    if (front === ports) front = undefined;
  };
}
