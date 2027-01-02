// Synthetic CryptoKit bridge. The database uses the installed the official native SQLite owner JS scheduler.
import '../testSupport/dailyReportCalendarTestFixture';
import type { SqlDatabase } from '@orot/storage';
import type { DB } from '../../../storage/officialDatabaseClient';
import { openOpSqliteWorker } from '../../../../test-support/opSqliteWorkerFixture';
import { guardCanonicalConnection } from '../../../storage/canonicalLocalStartup';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import type { NativeSettledTransaction } from '../../../storage/nativeTransactionSettlement';
import { atomicReportService } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

// The injected ordinary handle below has the production receipt API and uses
// the installed the official native SQLite owner JS transaction implementation on a host SQLite worker.
jest.mock('../../../storage/officialDatabaseClient', () => ({}));

test.each(['insert', 'delete'] as const)(
  'the report is committed before a source %s submitted while it is written',
  async mutation => {
    const { database: raw, close } = openOpSqliteWorker(':memory:', false);
    let queued: Promise<unknown> | undefined;
    const events: string[] = [];
    let armed = false;
    const observed: SqlDatabase = {
      execute(query, parameters) {
        if (
          armed &&
          /^(INSERT INTO|DELETE FROM) health_observations/.test(query)
        )
          events.push('source sent to connection');
        return raw.execute(query, parameters);
      },
      transaction: operation =>
        raw.transaction(tx => {
          return operation({
            ...tx,
            commit() {
              const receipt = tx.commit();
              if (armed) events.push('report committed');
              return receipt;
            },
            execute(query, parameters) {
              const statement = tx.execute(query, parameters);
              const firstInsert = query.startsWith(
                'INSERT INTO symptom_summary_runs',
              );
              if (!armed || queued) return statement;
              const submitSourceWrite = () => {
                const extra = { ...reportObservation, id: 'late-observation' };
                const write =
                  mutation === 'delete'
                    ? database.execute(
                        'DELETE FROM health_observations WHERE id = ?',
                        [reportObservation.id],
                      )
                    : database.execute(
                        'INSERT INTO health_observations (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
                        [
                          extra.id,
                          extra.effectiveAt,
                          extra.recordedAt ?? null,
                          extra.ingestedAt,
                          JSON.stringify(extra),
                        ],
                      );
                queued = write.then(() =>
                  events.push('source statement settled'),
                );
              };
              if (firstInsert) submitSourceWrite();
              return statement;
            },
          });
        }),
    };
    const selectOwnedTransactions = jest.fn();
    const transactionWithSettlement: NativeSettledTransaction = async (
      operation,
      settle,
    ) => {
      try {
        await observed.transaction(operation);
        settle('committed');
      } catch (error) {
        settle('rolled_back');
        throw error;
      }
    };
    const canonicalFixture = {
      ...observed,
      selectOwnedTransactions,
      transactionWithSettlement,
      closeOwnedPhysical: async () => {
        await close();
      },
    };
    const database = agentMemoryDatabaseFacade(
      guardCanonicalConnection(canonicalFixture as unknown as DB, () => {}),
    );
    try {
      await prepareReportDatabase(database);
      const model = reportProvider();
      const dispatched = jest.spyOn(model, 'generate');
      armed = true;
      const result = await atomicReportService(
        database,
        model,
        'candidate',
        false,
        async () => 'authorized',
      )(reportRequest());
      expect(dispatched).toHaveBeenCalledTimes(1);
      expect(queued).toBeDefined();
      await queued;
      const rows = (
        await raw.execute('SELECT active_run_id FROM daily_report_heads')
      ).rows;
      const records = (
        await raw.execute('SELECT id FROM health_observations ORDER BY id')
      ).rows;
      expect(selectOwnedTransactions).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('completed');
      expect(events).toEqual([
        'report committed',
        'source sent to connection',
        'source statement settled',
      ]);
      expect(rows).toEqual([{ active_run_id: 'candidate' }]);
      expect(records).toEqual(
        mutation === 'delete'
          ? []
          : [{ id: 'late-observation' }, { id: reportObservation.id }],
      );
    } finally {
      await close();
    }
  },
);
