import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
  reportService,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createDailyReportStorage } from '../dailyReportStorage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { savedReportIdentity } from '../savedReportIdentity';
import { summaryCatalogRevisions } from '../summaryCatalogRevisions';
import { withoutSavedReportChecks } from '../testSupport/withoutSavedReportChecks';

const identity = createDailyReportIdentity('2035-01-01', 'UTC');
const head = 'SELECT deleted FROM daily_report_heads';
const body = 'SELECT h.active_run_id';
type Write = 'none' | 'unrelated' | 'cited edit';
type When = 'saved row read' | 'head probe';

/** Count the display lookup's own SQL, and issue one record write through
 * the product repository right after the given SELECT returns (the write is
 * queued behind the open read transaction). */
function overlapped(database: SqlDatabase, write: Write, when: When) {
  const sql: string[] = [];
  let pending: Promise<unknown> | undefined;
  let records: ReturnType<typeof createRecordRepository> | undefined;
  const issue = () => {
    if (write === 'none' || pending) return;
    pending = records!.put(
      'health_observation',
      write === 'cited edit'
        ? {
            ...reportObservation,
            value: { kind: 'quantity', amount: 109, unit: 'count/min' },
          }
        : {
            ...reportObservation,
            id: 'synthetic-unrelated',
            effectiveAt: '2035-02-01T01:00:00Z',
          },
    );
  };
  const traced: SqlDatabase = {
    execute: async (query, values) => {
      sql.push(query);
      return database.execute(query, values);
    },
    transaction: operation =>
      database.transaction(tx =>
        operation({
          ...tx,
          async execute(query, values) {
            sql.push(query);
            const result = await tx.execute(query, values);
            if (query.includes(when === 'head probe' ? head : body)) issue();
            return result;
          },
        }),
      ),
  };
  // The product's protected connection: the write retires the read epoch.
  const guarded = guardedNativeDatabase(traced);
  records = createRecordRepository(guarded);
  return { traced: guarded, sql, settled: () => pending };
}

async function savedReport() {
  const f = openSqliteTestDatabase(':memory:');
  await prepareReportDatabase(f.database);
  const result = await reportService(
    f.database,
    reportProvider(),
  )(reportRequest());
  expect(result.status).toBe('completed');
  return f;
}

/** The At a Glance and dedicated daily screens read the saved report once:
 * a record write that overlaps the read (an out-of-period heart rate, or an
 * edit of the cited heart rate from 72 to 109, issued while the saved row or
 * the head is read) changes neither the SQL count nor the body, runs no
 * check, and never sends the display to the strict lookup. */
test.each<[Write, When]>([
  ['none', 'saved row read'],
  ['unrelated', 'saved row read'],
  ['cited edit', 'saved row read'],
  ['unrelated', 'head probe'],
  ['cited edit', 'head probe'],
])(
  'a display read with %s write during the %s reads saved values once',
  async (write, when) => {
    const f = await savedReport();
    try {
      const run = overlapped(f.database, write, when);
      const result = await withoutSavedReportChecks(() =>
        createDailyReportStorage(run.traced).lookup(
          identity,
          new AbortController().signal,
          'overview-presentation',
        ),
      );
      await run.settled();
      expect(result.status).toBe('saved');
      expect(JSON.stringify(result)).toContain('72');
      expect(run.sql.filter(q => q.includes(head))).toHaveLength(1);
      expect(run.sql.filter(q => q.includes(body))).toHaveLength(1);
      // Only the display's own reads (the overlapping write excluded).
      expect(run.sql.filter(q => !q.startsWith('INSERT'))).toHaveLength(2);
      // A reopen after the write still shows the saved body.
      const reopened = await withoutSavedReportChecks(() =>
        createDailyReportStorage(f.database).lookup(
          identity,
          undefined,
          'overview-presentation',
        ),
      );
      expect(reopened.status).toBe('saved');
    } finally {
      f.close();
    }
  },
);

test('a display read with no saved report is empty, with no strict lookup', async () => {
  const f = openSqliteTestDatabase(':memory:');
  try {
    await prepareReportDatabase(f.database);
    const run = overlapped(f.database, 'none', 'saved row read');
    const result = await withoutSavedReportChecks(() =>
      createDailyReportStorage(run.traced).lookup(
        identity,
        undefined,
        'overview-presentation',
      ),
    );
    expect(result.status).toBe('missing');
    expect(run.sql).toHaveLength(1);
  } finally {
    f.close();
  }
});

test('a display read after the cited record is deleted withdraws the report', async () => {
  const f = await savedReport();
  try {
    await createRecordRepository(f.database).delete(
      'health_observation',
      reportObservation.id,
    );
    const result = await withoutSavedReportChecks(() =>
      createDailyReportStorage(f.database).lookup(
        identity,
        undefined,
        'overview-presentation',
      ),
    );
    expect(result.status).not.toBe('saved');
  } finally {
    f.close();
  }
});

test('a saved report without the catalog remains visible without deletion authority', async () => {
  const f = await savedReport();
  try {
    await f.database.execute(`DROP TABLE ${summaryCatalogRevisions}`);
    const result = await createDailyReportStorage(f.database).lookup(
      identity,
      undefined,
      'overview-presentation',
    );
    if (result.status !== 'saved') throw Error('Missing saved daily report');
    expect(savedReportIdentity(result.report)).toBeUndefined();
  } finally {
    f.close();
  }
});
