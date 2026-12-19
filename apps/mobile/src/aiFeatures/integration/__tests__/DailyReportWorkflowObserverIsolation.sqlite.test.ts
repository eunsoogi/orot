import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { readSavedDailyReportArtifact } from '../../../storage/dailyReportArtifactValidation';
import {
  createDailyReportDeadlineContext,
  dailyReportDeadlineFailure,
} from '../dailyReportDeadline';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  reportService,
} from '../testSupport/dailyReportFailureStageFixtures';

const install = mockNativeModulePerTest('OrotProviderDiagnostics');

test.each([
  null,
  'workflow/started',
  'data/started',
  'validation/started',
  'persistence/started',
  'persistence/completed',
  'workflow/result',
] as const)('Daily stores and reuses the same result if %s throws', broken =>
  withReopenableDatabase(async connection => {
    const { database } = connection;
    await prepareReportDatabase(database);
    const provider = reportProvider();
    const generate = jest.spyOn(provider, 'generate');
    const thrown: string[] = [];
    let reuse = false;
    install({
      enabled: true,
      report(feature: string, stage: string, outcome: string) {
        const event = stage + '/' + outcome;
        if (
          feature !== 'daily_report' ||
          event !== broken ||
          (stage === 'persistence' && generate.mock.calls.length === 0)
        )
          return;
        thrown.push(reuse ? 'reuse' : 'create');
        throw new Error('Synthetic optional diagnostics unavailable.');
      },
    });
    const created = await reportService(database, provider)(reportRequest());
    if (created.status !== 'completed')
      throw new Error('Expected exactly one successful Daily report.');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(thrown.includes('create')).toBe(broken !== null);

    reuse = true;
    connection.reopen();
    const reopened = connection.database;
    const saved = await readSavedDailyReportArtifact(reopened, created.runId);
    expect(saved?.report).toEqual(created.report);
    expect(saved?.context).toEqual(created.context);
    const result = await reportService(reopened, provider)(reportRequest());
    expect(result).toMatchObject({
      status: 'reused',
      runId: created.runId,
      report: created.report,
      context: created.context,
    });
    expect(thrown.includes('reuse')).toBe(
      broken !== null && /^(?:workflow|persistence)\//u.test(broken),
    );
    expect(generate).toHaveBeenCalledTimes(1);
    const rows = await reopened.execute('SELECT id FROM symptom_summary_runs');
    expect(rows.rows).toEqual([{ id: created.runId }]);
  }),
);

test('an unavailable diagnostic cannot interrupt the stage deadline', () => {
  const report = jest.fn(() => {
    throw new Error('Synthetic optional diagnostics unavailable.');
  });
  install({ enabled: true, report });
  const deadline = createDailyReportDeadlineContext('provider');
  expect(dailyReportDeadlineFailure(deadline)).toEqual({
    status: 'failed',
    code: 'timeout',
  });
  expect(deadline.timedOut).toBe(true);
  expect(report).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledWith(
    'daily_report',
    'provider_error',
    'failed',
  );
});
