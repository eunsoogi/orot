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
      const ports: CarriedSummaryPorts = front;
      const done = attempted.get(database) ?? new Set<string>();
      attempted.set(database, done);
      let pending: readonly PendingCarriedReport[] = [];
      let sent = false;
      try {
        const { readPendingCarriedReports } =
          await carriedSummaryModules.store();
        const { writeCarriedSummary } = await carriedSummaryModules.writer();
        pending = await readPendingCarriedReports(database);
        if (pending.some(report => !done.has(key(report))))
          await writeCarriedSummary(
            database,
            pending,
            ports,
            () => (sent ||= front === ports),
            new AbortController().signal,
          );
      } catch {
        // The report is saved and shown whatever happens here.
      }
      // The app left before anything was sent, so these reports still have
      // their one request. It is sent on return.
      if (!sent && front !== ports) waiting.add(database);
      else for (const report of pending) done.add(key(report));
    }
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
