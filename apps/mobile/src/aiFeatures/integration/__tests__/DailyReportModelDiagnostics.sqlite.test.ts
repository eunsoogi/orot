import { providerFailure } from '@orot/model-runtime';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { readSavedDailyReportArtifact } from '../../../storage/dailyReportArtifactValidation';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  reportService,
} from '../testSupport/dailyReportFailureStageFixtures';

const install = mockNativeModulePerTest('OrotProviderDiagnostics');
const cases = [
  ['selection-started', 'completed', false],
  ['provider_error-started', 'completed', false],
  ['provider_error-completed', 'completed', true],
  ['validation-completed', 'completed', false],
  ['provider_error-failed', 'provider_refused', false],
  ['all-model-stages', 'provider_refused', true],
  ['provider_error-provider_unavailable', 'provider_unavailable', false],
  ['workflow-consent_required', 'consent_required', true],
] as const;

test.each(cases)(
  'Daily preserves %s diagnostics without changing %s, dispatch, or storage',
  (broken, expected, remoteProcessing) =>
    withReopenableDatabase(async connection => {
      const { database } = connection;
      await prepareReportDatabase(database);
      const provider = reportProvider();
      const generate = jest.spyOn(provider, 'generate');
      const denied = expected === 'consent_required';
      const authorize = jest.fn(async () =>
        denied ? ('renewal_required' as const) : ('authorized' as const),
      );
      if (
        expected === 'provider_refused' ||
        expected === 'provider_unavailable'
      ) {
        generate.mockResolvedValue(
          providerFailure({
            code:
              expected === 'provider_refused'
                ? 'safety_refusal'
                : 'provider_unavailable',
            message: 'Synthetic result classification.',
            retryable: false,
          }),
        );
      }
      const injectedFaults: string[] = [];
      install({
        enabled: true,
        report(feature: string, stage: string, outcome: string) {
          if (feature !== 'daily_report') return;
          const receipt = stage + '-' + outcome;
          if (
            (receipt === broken &&
              (broken !== 'validation-completed' ||
                injectedFaults.length === 0)) ||
            (broken === 'all-model-stages' &&
              ['selection', 'provider_error', 'validation'].includes(stage))
          ) {
            injectedFaults.push(receipt);
            throw new Error('Synthetic unavailable diagnostics observer.');
          }
        },
      });
      const service = reportService(database, provider, {
        remoteProcessing,
        authorize,
      });
      const result = await service(reportRequest());
      expect(injectedFaults.length).toBeGreaterThan(0);
      expect(authorize).toHaveBeenCalledTimes(remoteProcessing ? 1 : 0);
      expect(generate).toHaveBeenCalledTimes(denied ? 0 : 1);
      if (remoteProcessing && !denied) {
        expect(authorize).toHaveBeenCalledWith(
          expect.objectContaining({
            providerId: provider.id,
            recipient: 'synthetic recipient',
            payload: generate.mock.calls[0]![0],
          }),
        );
      }
      const terminal = (
        await database.execute('SELECT result_json FROM symptom_summary_runs')
      ).rows;
      expect(terminal).toHaveLength(expected === 'completed' ? 1 : 0);
      if (expected === 'completed') {
        if (result.status !== 'completed')
          throw new Error('The selected result was lost.');
        const stored = terminal[0]?.result_json;
        connection.reopen();
        const exact = await readSavedDailyReportArtifact(
          connection.database,
          result.runId,
        );
        expect(exact?.report).toEqual(result.report);
        expect(exact?.context).toEqual(result.context);
        expect(
          (
            await connection.database.execute(
              'SELECT result_json FROM symptom_summary_runs',
            )
          ).rows,
        ).toEqual([{ result_json: stored }]);
      } else {
        expect(result).toMatchObject({ status: 'failed', code: expected });
      }
      expect(generate).toHaveBeenCalledTimes(denied ? 0 : 1);
    }),
);
