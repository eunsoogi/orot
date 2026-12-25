import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import * as diagnostics from '../../../providers/diagnostics';
import { createDailyReportService } from '../dailyReportService';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import {
  atMost,
  run,
} from '../testSupport/dailyReportContinuationCapacityFixture';

test.each(['app_admission', 'provider_context'] as const)(
  'Daily shared graph distinguishes declared capacity from a provider context failure (%s)',
  async boundary => {
    const connection = openSqliteTestDatabase(':memory:');
    const log = jest.spyOn(diagnostics, 'providerDiagnostic');
    const provider = reportProvider();
    const generate = jest.spyOn(provider, 'generate').mockResolvedValue({
      ok: false,
      error: {
        code: 'context_limit',
        message: 'synthetic private provider text',
        retryable: false,
      },
    });
    const selected = selectedReportProvider(provider, true);
    const consent = dailyTestConsent();
    try {
      await prepareReportDatabase(connection.database);
      const service = createDailyReportService({
        database: connection.database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'synthetic-daily-budget-boundary',
        resolveSelected: async () => ({
          ...selected,
          option: {
            ...selected.option,
            contextWindowTokens: boundary === 'app_admission' ? 512 : 8192,
          },
        }),
        consent,
      });
      await expect(service(reportRequest())).resolves.toEqual({
        status: 'failed',
        code: 'budget_exceeded',
      });
      const dispatched = boundary === 'provider_context';
      expect(generate).toHaveBeenCalledTimes(Number(dispatched));
      expect(consent.authorize).toHaveBeenCalledTimes(Number(dispatched));
      if (dispatched)
        expect(consent.authorize.mock.calls[0]?.[0].payload).toEqual(
          generate.mock.calls[0]?.[0],
        );
      expect(
        await connection.database.execute(
          'SELECT identity_key FROM daily_report_heads',
        ),
      ).toMatchObject({ rows: [] });
      expect(log).toHaveBeenCalledWith(
        'daily_report',
        'workflow',
        'budget_exceeded',
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain(
        'synthetic private provider text',
      );
    } finally {
      connection.close();
      log.mockRestore();
      generate.mockRestore();
    }
  },
);

test('Daily does not impose a second app quota on a native continuation; a real typed SDK refusal settles without publishing', async () => {
  const completed = await run(atMost, 1);
  const refused = await run(atMost, 1, false, {
    index: 1,
    code: 'CONTEXT_LIMIT_EXCEEDED',
  });
  expect(completed.report.status).toBe('completed');
  expect(completed.heads).toBe(1);
  expect(refused.report).toEqual({ status: 'failed', code: 'budget_exceeded' });
  expect(refused.heads).toBe(0);
  expect(refused.calls).toHaveLength(2);
  expect(refused.wires[1]?.nativeToolResults).toEqual(
    completed.wires[1]?.nativeToolResults,
  );
  expect(refused.wires[1]?.analysisContextWindow).toBeUndefined();
  expect(refused.wires[1]?.maxOutputTokens).toBeUndefined();
});
