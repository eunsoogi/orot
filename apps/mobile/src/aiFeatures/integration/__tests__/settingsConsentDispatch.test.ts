import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createDailyReportService } from '../dailyReportService';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  reportObservation,
  reportProvider,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
test('shared Daily retains exact Settings permission until dispatch', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await createRecordRepository(database).put(
      'health_observation',
      reportObservation,
    );
    const provider = reportProvider();
    const generate = jest.spyOn(provider, 'generate');
    const selected = selectedReportProvider(provider, true);
    const runId = 'settings-consent-synthetic';
    let approved: OutboundProcessingRequest | undefined;
    let revoked = false;
    let checks = 0;
    const authorize = jest.fn(async (request: OutboundProcessingRequest) => {
      approved = request;
      return 'authorized' as const;
    });
    const isAuthorizationCurrent = jest.fn(
      (request: OutboundProcessingRequest) => {
        if (++checks === 2) revoked = true;
        return request === approved && !revoked;
      },
    );
    const result = await createDailyReportService({
      database,
      consent: { authorize, isAuthorizationCurrent },
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => runId,
      resolveSelected: async () => selected,
    })(reportRequest());

    expect(authorize).toHaveBeenCalledTimes(1);
    expect(isAuthorizationCurrent).toHaveBeenCalledTimes(2);
    for (const [request] of isAuthorizationCurrent.mock.calls)
      expect(request).toBe(approved);
    expect(result).toEqual({ status: 'failed', code: 'consent_required' });
    expect(generate).not.toHaveBeenCalled();
    expect(await readAtomicReportPersistence(database, runId)).toEqual({
      heads: [],
      row: [],
    });
  });
});
