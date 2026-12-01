import { createDailyReportIdentity } from '@orot/domain';
import { runMigrations, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../dailyReportStorage';
import {
  guardedNativeDatabase,
  acquireIndependentReadEpoch,
} from '../protectedReadEpoch';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';

const today = createDailyReportIdentity('2035-01-01', 'UTC');

async function seededReportStore(injectFailure?: () => void) {
  const sqlite = openSqliteTestDatabase(':memory:');
  const queries: string[] = [];
  try {
    await runMigrations(sqlite.database);
    const traced =
      (execute: SqlDatabase['execute']): SqlDatabase['execute'] =>
      async (sql, values) => {
        queries.push(sql);
        if (
          sql.includes('DROP TRIGGER IF EXISTS summary_manual_history_deleted')
        )
          injectFailure?.();
        return execute(sql, values);
      };
    const database = agentMemoryDatabaseFacade({
      execute: traced(sqlite.database.execute),
      transaction: operation =>
        sqlite.database.transaction(tx =>
          operation({ ...tx, execute: traced(tx.execute) }),
        ),
    });
    return { database, queries, sqlite };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

const counts = (queries: readonly string[]) => ({
  schema: queries.filter(query =>
    query.includes('DROP TRIGGER IF EXISTS summary_manual_history_deleted'),
  ).length,
  unrelatedList: queries.filter(query =>
    query.includes('SELECT r.id, r.created_at, r.model_name'),
  ).length,
  head: queries.filter(query => query.includes('FROM daily_report_heads'))
    .length,
});

test('shares schema setup on the exact facade, not Daily Report head data', async () => {
  const same = await seededReportStore();
  const separate = await seededReportStore();
  try {
    const current = () => createDailyReportStorage(same.database).lookup(today);
    const both = await Promise.all([current(), current()]);
    expect(both.map(value => value.status)).toEqual(['missing', 'missing']);
    expect(counts(same.queries)).toEqual({
      schema: 1,
      unrelatedList: 0,
      head: 2,
    });

    await same.sqlite.database.execute(
      'INSERT INTO daily_report_heads(identity_key, active_run_id, revision, deleted) VALUES (?, NULL, 1, 1)',
      [today.key],
    );
    expect((await current()).status).toBe('deleted');
    expect(counts(same.queries)).toEqual({
      schema: 1,
      unrelatedList: 0,
      head: 3,
    });

    expect(
      (await createDailyReportStorage(separate.database).lookup(today)).status,
    ).toBe('missing');
    expect(counts(separate.queries)).toEqual({
      schema: 1,
      unrelatedList: 0,
      head: 1,
    });
  } finally {
    separate.sqlite.close();
    same.sqlite.close();
  }
});

test('one failed initialization is shared but does not poison the next caller', async () => {
  let failed = true;
  const f = await seededReportStore(() => {
    if (failed) throw new Error('Synthetic schema setup interrupted');
  });
  try {
    const lookup = () => createDailyReportStorage(f.database).lookup(today);
    const both = await Promise.all([lookup(), lookup()]);
    expect(both.map(value => value.status)).toEqual(['error', 'error']);
    expect(counts(f.queries)).toEqual({ schema: 1, unrelatedList: 0, head: 0 });
    failed = false;
    expect((await lookup()).status).toBe('missing');
    expect(counts(f.queries)).toEqual({ schema: 2, unrelatedList: 0, head: 1 });
  } finally {
    f.sqlite.close();
  }
});

test('a newly opened Overview does not retire the chart when today and tomorrow have no Daily Report heads', async () => {
  for (let i = 0; i < 2; i++) {
    const sqlite = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(sqlite.database);
      const owner = guardedNativeDatabase(sqlite.database);
      await createSymptomSummaryStorage(owner).list();
      const database = agentMemoryDatabaseFacade(owner);
      const lookup = createDailyReportStorage(database).lookup;
      const epoch = acquireIndependentReadEpoch(owner);
      if (!epoch) throw new Error('Missing synthetic primary proof');
      try {
        const tomorrow = createDailyReportIdentity('2035-01-02', 'UTC');
        for (const identity of [today, tomorrow]) {
          const result = await lookup(
            identity,
            undefined,
            'overview-presentation',
          );
          expect(result.status).toBe('missing');
          expect(epoch.current()).toBe(true);
        }
        await owner.execute(
          'INSERT INTO daily_report_heads(identity_key, active_run_id, revision, deleted) VALUES (?, NULL, 1, 1)',
          [tomorrow.key],
        );
        expect(
          (await lookup(tomorrow, undefined, 'overview-presentation')).status,
        ).toBe('deleted');
      } finally {
        epoch.dispose();
      }
    } finally {
      sqlite.close();
    }
  }
});

test.each([
  'concurrent head',
  'tombstone removed',
  'tombstone replaced',
  'cancelled',
] as const)(
  'the Overview probe discards its head state when the admission ends (%s)',
  async mode => {
    const sqlite = openSqliteTestDatabase(':memory:');
    const controller = new AbortController();
    try {
      await runMigrations(sqlite.database);
      if (mode !== 'concurrent head') {
        await sqlite.database.execute(
          'INSERT INTO daily_report_heads(identity_key, active_run_id, revision, deleted) VALUES (?, NULL, 1, 1)',
          [today.key],
        );
      }
      let interleaved = false;
      let fullLookup = false;
      let mutation: ReturnType<SqlDatabase['execute']> | undefined;
      const owner: SqlDatabase = guardedNativeDatabase({
        execute: sqlite.database.execute,
        transaction: operation =>
          sqlite.database.transaction(tx =>
            operation({
              ...tx,
              async execute(sql, parameters) {
                if (sql.includes('LEFT JOIN symptom_summary_runs'))
                  fullLookup = true;
                const result = await tx.execute(sql, parameters);
                if (
                  sql.startsWith('SELECT deleted FROM daily_report_heads') &&
                  !interleaved
                ) {
                  interleaved = true;
                  if (mode === 'cancelled') controller.abort();
                  else {
                    const statements = {
                      'concurrent head':
                        'INSERT INTO daily_report_heads(identity_key, active_run_id, revision, deleted) VALUES (?, NULL, 1, 1)',
                      'tombstone removed':
                        'DELETE FROM daily_report_heads WHERE identity_key = ?',
                      'tombstone replaced':
                        "UPDATE daily_report_heads SET active_run_id = 'replacement', deleted = 0, revision = 2 WHERE identity_key = ?",
                    };
                    mutation = owner.execute(statements[mode], [today.key]);
                  }
                }
                return result;
              },
            }),
          ),
      });
      const database = agentMemoryDatabaseFacade(owner);
      await createSymptomSummaryStorage(owner).list();
      const result = await createDailyReportStorage(database).lookup(
        today,
        controller.signal,
        'overview-presentation',
      );
      await mutation;
      expect(interleaved).toBe(true);
      expect(fullLookup).toBe(mode !== 'cancelled');
      expect(result.status).toBe(
        {
          'concurrent head': 'deleted',
          'tombstone removed': 'missing',
          // The complete saved-head lookup, not the just-observed tombstone,
          // applies the existing rule for a replacement without a usable body.
          'tombstone replaced': 'deleted',
          cancelled: 'error',
        }[mode],
      );
    } finally {
      sqlite.close();
    }
  },
);
