import type { SqlDatabase } from '@orot/storage';
import {
  beginOverviewReadTrace,
  type OverviewCommit,
  type OverviewReadTrace,
  type OverviewTraceCard,
  type OverviewTracePath,
} from './overviewReadTrace';

/** A read result whose screen commit is judged later, by the card. */
const handed = new WeakMap<
  object,
  { trace: OverviewReadTrace; owner?: SqlDatabase }
>();

/** One At a Glance card read under an opt-in trace (#3150). With the
 * diagnostics flag off every method is a no-op and `open` runs the work as is.
 * The card, phase, query and SQLite code of a failure come from the log
 * alone: a failed statement on the shared database tags its error with the
 * fixed query name (see `noteOverviewSqlFailure`). */
export function traceOverviewCard(
  card: OverviewTraceCard,
  path: OverviewTracePath,
  /** The database owner the read uses, when known before it settles. */
  owner?: SqlDatabase,
) {
  const trace = beginOverviewReadTrace(card, path);
  let bound = owner;
  return {
    id: trace?.id,
    open: <T>(work: () => Promise<T>) => (trace ? trace.open(work) : work()),
    /** The owner the read acquired: a later failure or result ends with
     * this owner's version. */
    own(database: SqlDatabase | undefined) {
      bound = database ?? bound;
    },
    /** The card's display judgment. A rejection reason marks a decode
     * rejection after SQL succeeded. */
    settle(outcome: OverviewCommit, reason?: string, database?: SqlDatabase) {
      if (!trace) return;
      if (reason) trace.reject(reason);
      trace.commit(outcome, reason);
      trace.end(database ?? bound);
    },
    fail(error: unknown, database?: SqlDatabase) {
      if (!trace) return;
      trace.fail(error);
      trace.commit('error');
      trace.end(database ?? bound);
    },
    /** Hand the read result to the card, which commits it to the screen
     * (`commitOverviewCard`). A rejection or failure is recorded now. */
    hand<T extends object>(
      value: T,
      outcome?: { reason?: string; error?: unknown },
    ): T {
      if (!trace) return value;
      try {
        if (outcome?.error !== undefined) trace.fail(outcome.error);
        else if (outcome?.reason) trace.reject(outcome.reason);
        handed.set(value, { trace, owner: bound });
      } catch {
        // Diagnostics never alter the read.
      }
      return value;
    },
  };
}

/** The screen commit of a handed read result: what the card actually shows. */
export function commitOverviewCard(
  value: unknown,
  outcome: OverviewCommit,
  reason?: string,
) {
  try {
    if (!value || typeof value !== 'object') return;
    const read = handed.get(value);
    if (!read) return;
    handed.delete(value);
    read.trace.commit(outcome, reason);
    read.trace.end(read.owner);
  } catch {
    // Diagnostics never alter the display.
  }
}

/** A startup (cold first entry) card read: traced from start to the status
 * the preview shows. */
export function traceStartupCard<T extends { readonly status: string }>(
  card: OverviewTraceCard,
  read: () => Promise<T>,
  database: SqlDatabase,
): () => Promise<T> {
  return async () => {
    const trace = traceOverviewCard(card, 'startup');
    try {
      const value = await read();
      const shown = value.status === 'ready';
      const empty = value.status === 'verified-empty';
      trace.settle(
        shown ? 'shown' : empty ? 'empty' : 'unavailable',
        shown || empty ? undefined : 'not_displayable',
        database,
      );
      return value;
    } catch (error) {
      trace.fail(error, database);
      throw error;
    }
  };
}
