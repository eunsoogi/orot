import { installProviderDiagnosticsBridge } from '../../../../../test-support/providerDiagnosticsBridge';
import type { SqlDatabase, SqlExecutor, SqlTransaction } from '@orot/storage';
import * as calendarWindow from '../../window';

/** Content-free observations of one tool call. Marks carry the existing
 * closed diagnostic tokens; SQL events keep only times, a generation flag and
 * a returned-row count, never query text, bindings or values. */
export type HealthToolEvent =
  | { readonly kind: 'mark'; readonly at: number; readonly token: string }
  | {
      readonly kind: 'sql';
      readonly from: number;
      readonly to: number;
      readonly generation: boolean;
      readonly rows: number;
    }
  | {
      readonly kind: 'transaction';
      readonly from: number;
      readonly entered: number;
      readonly to: number;
    };

export interface HealthToolProbe {
  /** Pass this database to the production composition instead of the raw one. */
  readonly database: SqlDatabase;
  readonly events: HealthToolEvent[];
  calendarEnumerations(): number;
  reset(): void;
  dispose(): void;
}

const generationSql =
  /^\s*SELECT mutations, deletions FROM health_context_generation WHERE singleton = 1\s*$/;
// The React Native Jest preset replaces the global performance clock with
// Date.now. Stage boundaries need the host's monotonic sub-millisecond clock.
const { performance: hostClock } = require('node:perf_hooks') as {
  performance: { now(): number };
};
export const now = () => hostClock.now();

/** Observe one database owner without changing its results, ordering or
 * transaction behavior. The production modules receive the wrapper, so a
 * later change in the tool, reader or SQL changes these events by itself. */
export function installHealthToolProbe(raw: SqlDatabase): HealthToolProbe {
  const events: HealthToolEvent[] = [];
  const timed =
    (executor: SqlExecutor): SqlExecutor['execute'] =>
    async (query, parameters) => {
      const from = now();
      const result = await executor.execute(query, parameters);
      events.push({
        kind: 'sql',
        from,
        to: now(),
        generation: generationSql.test(query),
        rows: result.rows.length,
      });
      return result;
    };
  const database: SqlDatabase = {
    execute: timed(raw),
    async transaction(operation) {
      const from = now();
      let entered = from;
      try {
        await raw.transaction(async tx => {
          entered = now();
          const observed: SqlTransaction = {
            execute: timed(tx),
            commit: () => tx.commit(),
            rollback: () => tx.rollback(),
          };
          await operation(observed);
        });
      } finally {
        events.push({ kind: 'transaction', from, entered, to: now() });
      }
    },
  };
  // The production tool and reader already emit closed phase tokens through
  // the optional diagnostics bridge. Enabling it also tags aggregate statements.
  const restoreBridge = installProviderDiagnosticsBridge(
    (_feature, stage, outcome) =>
      events.push({ kind: 'mark', at: now(), token: `${stage}:${outcome}` }),
  );
  const calendar = jest.spyOn(calendarWindow, 'healthContextDays');
  return {
    database,
    events,
    calendarEnumerations: () => calendar.mock.calls.length,
    reset() {
      events.length = 0;
      calendar.mockClear();
    },
    dispose() {
      calendar.mockRestore();
      restoreBridge();
    },
  };
}
