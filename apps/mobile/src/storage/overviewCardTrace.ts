import type { SqlDatabase } from '@orot/storage';
import {
  beginOverviewReadTrace,
  type OverviewCommit,
  type OverviewTraceCard,
  type OverviewTracePath,
} from './overviewReadTrace';

/** One At a Glance card read under an opt-in trace (#3150). With the
 * diagnostics flag off every method is a no-op and `open` runs the work as is.
 * The card, phase, query and SQLite code of a failure come from the log
 * alone: a failed statement on the shared database tags its error with the
 * fixed query name (see `noteOverviewSqlFailure`). */
export function traceOverviewCard(
  card: OverviewTraceCard,
  path: OverviewTracePath,
) {
  const trace = beginOverviewReadTrace(card, path);
  return {
    id: trace?.id,
    open: <T>(work: () => Promise<T>) => (trace ? trace.open(work) : work()),
    /** The card's display judgment. A rejection reason marks a decode
     * rejection after SQL succeeded. */
    settle(outcome: OverviewCommit, reason?: string, database?: SqlDatabase) {
      if (!trace) return;
      if (reason) trace.reject(reason);
      trace.commit(outcome, reason);
      trace.end(database);
    },
    fail(error: unknown, database?: SqlDatabase) {
      if (!trace) return;
      trace.fail(error);
      trace.commit('error');
      trace.end(database);
    },
  };
}
