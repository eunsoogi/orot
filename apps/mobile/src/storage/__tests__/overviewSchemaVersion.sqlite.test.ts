import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

jest.mock('@op-engineering/op-sqlite', () => ({}));

/** A host SQLite handle with the native connection's receipt API. */

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

function canonical(database: SqlDatabase) {
  return {
    ...database,
    selectOwnedTransactions: jest.fn(),
    transactionWithSettlement: async (
      operation: Parameters<SqlDatabase['transaction']>[0],
      settle: (outcome: 'committed' | 'rolled_back') => void,
    ) => {
      try {
        await database.transaction(operation);
        settle('committed');
      } catch (error) {
        settle('rolled_back');
        throw error;
      }
    },
    closeOwnedPhysical: async () => {},
  } as never;
}

const sink = { enabled: true, report: jest.fn() };
beforeEach(() => {
  sink.report.mockReset();
  setDiagnostics(sink);
});

/** Fresh modules per test: the version record is process state. */
function freshTrace() {
  let modules!: typeof import('../overviewReadTrace') &
    typeof import('../canonicalLocalStorageSetup') &
    typeof import('../sharedDatabaseDiagnostics') &
    typeof import('../canonicalLocalStartup') &
    typeof import('../overviewCardTrace') &
    typeof import('../agentMemoryDatabaseFacade') &
    typeof import('@orot/storage');
  jest.isolateModules(() => {
    modules = {
      ...require('../overviewReadTrace'),
      ...require('../canonicalLocalStorageSetup'),
      ...require('../sharedDatabaseDiagnostics'),
      ...require('../canonicalLocalStartup'),
      ...require('../overviewCardTrace'),
      ...require('../agentMemoryDatabaseFacade'),
      ...require('@orot/storage'),
    };
  });
  return modules;
}
const schemaLines = () =>
  sink.report.mock.calls
    .filter(([feature]) => feature === 'overview_trace')
    .map(([, , fields]) => String(fields))
    .filter(fields => / p=schema /.test(fields))
    .map(fields => fields.replace(/^t=[0-9a-f]{8} /, ''));

/** #3150 (QA): a card trace reports the version of the owner its startup
 * finished migrating, as the database reports it, and never runs SQL for it:
 * not when the shared database is opened (before migration), not at the end
 * of a card read. */
test('the version is the migrated owner’s, recorded without SQL', async () => {
  const {
    beginOverviewReadTrace,
    completeCanonicalLocalStorageSetup,
    observeSharedDatabase,
    createRecordRepository,
    runMigrations,
    CURRENT_SCHEMA_VERSION,
    agentMemoryDatabaseFacade,
  } = freshTrace();
  const opened = openSqliteTestDatabase(':memory:');
  try {
    const statements: string[] = [];
    const execute = opened.database.execute.bind(opened.database);
    opened.database.execute = ((sql: string, args?: never) => {
      statements.push(sql);
      return execute(sql, args);
    }) as typeof opened.database.execute;
    // As guardCanonicalConnection opens it: before migration (version 0).
    const database = observeSharedDatabase(opened.database);
    await runMigrations(database);
    await completeCanonicalLocalStorageSetup(
      database,
      createRecordRepository(database),
      () => true,
    );
    const actual = (await opened.database.execute('PRAGMA user_version'))
      .rows[0]?.user_version;
    expect(actual).toBe(CURRENT_SCHEMA_VERSION);
    statements.length = 0;
    const trace = beginOverviewReadTrace('visit_questions', 'live')!;
    trace.commit('shown');
    trace.end(database);
    const live = beginOverviewReadTrace('possibility', 'live')!;
    live.commit('shown');
    live.end(database);
    // Summary and Possibility read through the owner's facade.
    const facade = beginOverviewReadTrace('health_summary', 'live')!;
    facade.end(agentMemoryDatabaseFacade(database));
    expect(schemaLines()).toEqual([
      `path=live p=schema v=${actual}`,
      `path=live p=schema v=${actual}`,
      `path=live p=schema v=${actual}`,
    ]);
    expect(statements.filter(sql => /user_version/.test(sql))).toEqual([]);
  } finally {
    opened.close();
  }
});

test('before any owner is initialized the version is explicitly unavailable', () => {
  const { beginOverviewReadTrace } = freshTrace();
  const trace = beginOverviewReadTrace('health_summary', 'startup')!;
  trace.fail(new Error('The encrypted database is not open.'));
  trace.end();
  expect(schemaLines()).toEqual(['path=startup p=schema v=unavailable']);
});

/** Only the trace's own owner's recorded version is reported: no owner, an
 * unregistered owner, or a later owner never borrows another's version. */
test('a trace reports only its own owner’s version', () => {
  const { beginOverviewReadTrace, noteOverviewSchemaVersion } = freshTrace();
  const first = {} as Parameters<typeof noteOverviewSchemaVersion>[0];
  const second = {} as Parameters<typeof noteOverviewSchemaVersion>[0];
  const unregistered = {} as Parameters<typeof noteOverviewSchemaVersion>[0];
  const end = (database?: typeof first) => {
    const trace = beginOverviewReadTrace('possibility', 'live')!;
    trace.end(database);
  };
  end();
  noteOverviewSchemaVersion(first, 20);
  end(first);
  end();
  noteOverviewSchemaVersion(second, 21);
  end(second);
  end(first);
  end(unregistered);
  end();
  expect(schemaLines()).toEqual([
    'path=live p=schema v=unavailable',
    'path=live p=schema v=20',
    'path=live p=schema v=unavailable',
    'path=live p=schema v=21',
    'path=live p=schema v=20',
    'path=live p=schema v=unavailable',
    'path=live p=schema v=unavailable',
  ]);
});

test('nothing is recorded while diagnostics are off', () => {
  const { beginOverviewReadTrace, noteOverviewSchemaVersion } = freshTrace();
  sink.enabled = false;
  try {
    noteOverviewSchemaVersion({} as never, 21);
  } finally {
    sink.enabled = true;
  }
  beginOverviewReadTrace('possibility', 'live')!.end();
  expect(schemaLines()).toEqual(['path=live p=schema v=unavailable']);
});

/** #3150 (QA): owner A is migrated and then physically closed; the
 * replacement B (a newer schema, 22) fails its startup. B's failed read
 * reports `unavailable`, never A's version; a late commit of A's read
 * reports A's own version, and a read handed without an owner none. */
test('a failed replacement never reports the replaced owner’s version', async () => {
  const {
    completeCanonicalLocalStorageSetup,
    guardCanonicalConnection,
    createRecordRepository,
    runMigrations,
    traceOverviewCard,
    commitOverviewCard,
  } = freshTrace();
  const first = openSqliteTestDatabase(':memory:');
  const second = openSqliteTestDatabase(':memory:');
  try {
    const a = guardCanonicalConnection(canonical(first.database), () => {});
    await runMigrations(a);
    await completeCanonicalLocalStorageSetup(
      a,
      createRecordRepository(a),
      () => true,
    );
    const late = traceOverviewCard('possibility', 'live', a).hand({});
    const ownerless = traceOverviewCard('visit_questions', 'live').hand({});
    first.close();
    await second.database.execute('PRAGMA user_version = 23');
    const b = guardCanonicalConnection(canonical(second.database), () => {});
    await expect(runMigrations(b)).rejects.toThrow(/newer/);
    const summary = traceOverviewCard('health_summary', 'live');
    const failure = new Error('The encrypted database is not open.');
    await expect(summary.open(() => Promise.reject(failure))).rejects.toBe(
      failure,
    );
    summary.fail(failure);
    commitOverviewCard(late, 'shown');
    commitOverviewCard(ownerless, 'shown');
    expect(schemaLines()).toEqual([
      'path=live p=schema v=unavailable',
      'path=live p=schema v=22',
      'path=live p=schema v=unavailable',
    ]);
    expect(
      sink.report.mock.calls.some(
        ([feature, card, fields]) =>
          feature === 'overview_trace' &&
          card === 'health_summary' &&
          / p=open r=failed /.test(String(fields)),
      ),
    ).toBe(true);
  } finally {
    second.close();
  }
});
