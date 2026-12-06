import { NativeModules } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

const sink = { enabled: true, report: jest.fn() };
beforeEach(() => {
  sink.report.mockReset();
  NativeModules.OrotProviderDiagnostics = sink;
});
afterEach(() => {
  delete NativeModules.OrotProviderDiagnostics;
});

/** Fresh modules per test: the version record is process state. */
function freshTrace() {
  let modules!: typeof import('../overviewReadTrace') &
    typeof import('../canonicalLocalStorageSetup') &
    typeof import('../sharedDatabaseDiagnostics') &
    typeof import('@orot/storage');
  jest.isolateModules(() => {
    modules = {
      ...require('../overviewReadTrace'),
      ...require('../canonicalLocalStorageSetup'),
      ...require('../sharedDatabaseDiagnostics'),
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
    trace.end();
    const live = beginOverviewReadTrace('possibility', 'live')!;
    live.commit('shown');
    live.end(database);
    expect(schemaLines()).toEqual([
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

test('a replaced owner reports its own version; none is pinned by a failure', () => {
  const { beginOverviewReadTrace, noteOverviewSchemaVersion } = freshTrace();
  const first = {} as Parameters<typeof noteOverviewSchemaVersion>[0];
  const second = {} as Parameters<typeof noteOverviewSchemaVersion>[0];
  const end = (database?: typeof first) => {
    const trace = beginOverviewReadTrace('possibility', 'live')!;
    trace.end(database);
  };
  end();
  noteOverviewSchemaVersion(first, 20);
  end(first);
  noteOverviewSchemaVersion(second, 21);
  end(second);
  end(first);
  end();
  expect(schemaLines()).toEqual([
    'path=live p=schema v=unavailable',
    'path=live p=schema v=20',
    'path=live p=schema v=21',
    'path=live p=schema v=20',
    'path=live p=schema v=21',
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
