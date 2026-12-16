import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  beginOverviewReadTrace,
  noteOverviewSchemaVersion,
} from '../overviewReadTrace';
import { observeSharedDatabase } from '../sharedDatabaseDiagnostics';
import {
  overviewQueryName,
  overviewTraceReasons,
  overviewTraceTables,
  overviewTraceVerbs,
  sqliteCode,
} from '../overviewTraceLabels';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

declare const require: (name: 'fs') => {
  readFileSync(path: string, encoding: 'utf8'): string;
};
declare const __dirname: string;

/** The native allow-list itself (ProcessDiagnosticWitness.overviewTracePattern),
 * rebuilt from the Swift source: every line JS emits must pass it. */
const swift = require('fs').readFileSync(
  `${__dirname}/../../../ios/OrotMobile/ProcessDiagnosticWitness.swift`,
  'utf8',
) as string;
const swiftList = (name: string) =>
  new RegExp(`static let ${name} = "([^"]+)"`).exec(swift)?.[1] ?? '';
const nativeShape = new RegExp(
  (/static let overviewTracePattern = (.+)$/m.exec(swift)?.[1] ?? '')
    .split(' + ')
    .map(part =>
      part === 'overviewTables'
        ? swiftList('overviewTables')
        : part === 'overviewReasons'
          ? swiftList('overviewReasons')
          : part.replace(/^#"/, '').replace(/"#$/, ''),
    )
    .join(''),
);

const sink = { enabled: true, report: jest.fn() };
beforeEach(() => {
  sink.enabled = true;
  sink.report.mockReset();
  setDiagnostics(sink);
});
afterAll(() => {
  setDiagnostics.restore();
});
const lines = () =>
  sink.report.mock.calls
    .filter(([feature]) => feature === 'overview_trace')
    .map(([, card, fields]) => {
      expect(fields).toMatch(nativeShape);
      return `${card} ${fields}`;
    });

test('nothing is traced, wrapped or sent while the opt-in flag is off', () => {
  sink.enabled = false;
  expect(beginOverviewReadTrace('possibility', 'live')).toBeUndefined();
  expect(sink.report).not.toHaveBeenCalled();
});

test('a failed statement names the card, query, phase and SQLite code', async () => {
  const opened = openSqliteTestDatabase(':memory:');
  try {
    // The shared database as the app opens it with diagnostics on.
    const database = observeSharedDatabase(opened.database);
    await database.execute(
      'CREATE TABLE conversation_artifacts (id TEXT, result_json TEXT)',
    );
    noteOverviewSchemaVersion(database, 21);
    sink.report.mockReset();
    const trace = beginOverviewReadTrace('possibility', 'startup')!;
    const failure = database.transaction(async tx => {
      await tx.execute(
        "SELECT id FROM conversation_artifacts WHERE json_type(result_json, '$.possibilityOriginal') IS NOT NULL AND id = ?",
        ['synthetic-private-id'],
      );
      await tx.execute('SELECT missing_column FROM conversation_artifacts');
    });
    await expect(failure).rejects.toThrow();
    trace.fail(await failure.catch(error => error));
    trace.commit('unavailable');
    trace.end(database);
    const id = trace.id;
    expect(lines()).toEqual([
      `possibility t=${id} path=startup p=execute q=select.conversation_artifacts r=failed c=error e=1`,
      `possibility t=${id} path=startup p=commit r=unavailable`,
      `possibility t=${id} path=startup p=schema v=21`,
    ]);
    expect(JSON.stringify(sink.report.mock.calls)).not.toMatch(
      /synthetic|missing_column|json_type/,
    );
  } finally {
    opened.close();
  }
});

test('a rejection after SQL succeeded is a decode step with a fixed reason', async () => {
  const trace = beginOverviewReadTrace('health_summary', 'live')!;
  trace.reject('none_displayable');
  // #3150 (QA): a reason outside the registered set never leaves JS.
  trace.reject('synthetic free reason');
  trace.fail(new Error('The saved Summary owner retired.'));
  const id = trace.id;
  expect(lines()).toEqual([
    `health_summary t=${id} path=live p=decode r=reject s=none_displayable`,
    `health_summary t=${id} path=live p=decode r=reject s=unregistered`,
    `health_summary t=${id} path=live p=decode r=failed c=error s=summary_owner_retired`,
  ]);
});

test('an open failure and a typed Visit reason stay fixed tokens', async () => {
  const trace = beginOverviewReadTrace('visit_questions', 'live')!;
  await expect(
    trace.open(async () => {
      throw new TypeError("Cannot read property 'map' of undefined");
    }),
  ).rejects.toThrow();
  const other = beginOverviewReadTrace('visit_questions', 'live')!;
  other.fail(Object.assign(new Error('x'), { reason: 'invalid_question' }));
  expect(lines()).toEqual([
    `visit_questions t=${trace.id} path=live p=open r=failed c=typeerror`,
    `visit_questions t=${other.id} path=live p=decode r=failed c=error s=invalid_question`,
  ]);
  expect(trace.id).not.toBe(other.id);
});

test.each([
  ['[op-sqlite] statement execution error: database is locked', 5],
  ['[op-sqlite] statement execution error: disk I/O error', 10],
  ['[op-sqlite] statement execution error: file is not a database', 26],
  ['[op-sqlite] bind error 25: column index out of range', 25],
  ['[op-sqlite] statement execution error: no such table: x', 1],
  ['The saved Summary owner retired.', undefined],
])('maps %p to SQLite code %p', (message, code) => {
  expect(sqliteCode(message)).toBe(code);
});

test('query names are registered code constants, never a free table name', () => {
  expect(
    overviewQueryName(
      "  SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    ),
  ).toBe('catalog.table_exists');
  expect(
    overviewQueryName('SELECT payload_json FROM visit_questions WHERE id = ?'),
  ).toBe('select.visit_questions');
  // #3150 (QA): a table outside the card read paths is never named.
  expect(
    overviewQueryName(
      'UPDATE synthetic_private_table SET payload = ? WHERE id = ?',
    ),
  ).toBe('unregistered');
  expect(overviewQueryName('UPDATE records SET payload = ?')).toBe(
    'unregistered',
  );
  expect(overviewQueryName('weird')).toBe('unregistered');
});

/** The native witness drops any trace field outside the registered sets; its
 * lists must match the JS labels exactly. */
test('the native allow-list registers exactly the JS tables and reasons', () => {
  expect(swiftList('overviewTables').split('|')).toEqual([
    ...overviewTraceTables,
  ]);
  expect(swiftList('overviewReasons').split('|')).toEqual([
    ...overviewTraceReasons,
  ]);
  expect(swift).toContain(overviewTraceVerbs.join('|'));
  expect(
    't=0123abcd path=live p=execute q=select.private_table r=ok',
  ).not.toMatch(nativeShape);
});
