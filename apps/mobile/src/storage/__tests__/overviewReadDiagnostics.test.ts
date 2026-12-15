import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  classifyOverviewReadError,
  reportOverviewRead,
  reportedAs,
} from '../overviewReadDiagnostics';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

const sink = { enabled: false, report: jest.fn() };
beforeEach(() => {
  sink.enabled = false;
  sink.report.mockReset();
  setDiagnostics(sink);
});
afterAll(() => {
  setDiagnostics.restore();
});

test.each([
  [new Error('Exception in HostFunction: SQLITE_BUSY'), 'sqlite_busy'],
  [new Error('database is locked'), 'sqlite_locked'],
  [new Error('file is not a database'), 'sqlite_notadb'],
  [new Error('disk I/O error (code 10)'), 'sqlite_ioerr'],
  [new Error('database disk image is malformed'), 'sqlite_corrupt'],
  [new Error('no such column: synthetic'), 'sqlite_schema'],
  [new Error('SQLITE_ERROR near "x"'), 'sqlite_other'],
  [new Error('The encrypted database is not open.'), 'not_open'],
  [new Error('The saved Summary owner retired.'), 'owner_retired'],
  [Object.assign(new Error('x'), { name: 'AbortError' }), 'aborted'],
  [new SyntaxError('Unexpected token'), 'json_decode'],
  [new TypeError('undefined is not an object'), 'type_error'],
  ['synthetic', 'other'],
])('classifies %p as %s', (error, outcome) => {
  expect(classifyOverviewReadError(error)).toBe(outcome);
});

test('reports only fixed labels, and only when the opt-in sink is on', () => {
  const error = new Error(
    'no such table: synthetic_private_name WHERE id = "synthetic-id"',
  );
  reportOverviewRead('daily_presentation', { error });
  expect(sink.report).not.toHaveBeenCalled();
  sink.enabled = true;
  reportOverviewRead('daily_presentation', { error });
  reportOverviewRead('possibility_selection', 'no_displayable');
  expect(reportedAs('startup_summary', 'fallback')(error)).toBe('fallback');
  expect(sink.report.mock.calls).toEqual([
    ['overview_read', 'daily_presentation', 'sqlite_schema'],
    ['overview_read', 'possibility_selection', 'no_displayable'],
    ['overview_read', 'startup_summary', 'sqlite_schema'],
  ]);
  expect(JSON.stringify(sink.report.mock.calls)).not.toMatch(/synthetic/);
});

test('a throwing sink never reaches the read', () => {
  sink.enabled = true;
  sink.report.mockImplementation(() => {
    throw new Error('sink failed');
  });
  expect(() =>
    reportOverviewRead('daily_head', { error: new Error('x') }),
  ).not.toThrow();
});
