import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createDailyReportService } from '../dailyReportService';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  reportObservation,
  reportProvider,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import { createPublicWebEvidence } from '../publicWebEvidence';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';

function consent() {
  let current = true;
  let approved: OutboundProcessingRequest | undefined;
  return {
    revoke() {
      current = false;
    },
    port: {
      authorize: async (request: OutboundProcessingRequest) => {
        approved = request;
        return 'authorized' as const;
      },
      isAuthorizationCurrent: (request: OutboundProcessingRequest) =>
        current && request === approved,
    },
  };
}

test('public search preserves the exact outbound witness after its awaited source fence', async () => {
  const fixture = publicEvidenceFixture();
  const gate = consent();
  const web = createPublicWebEvidence({
    ...fixture,
    consent: gate.port,
    beforeDispatch: async () => {
      await Promise.resolve();
      gate.revoke();
      return true;
    },
  })!;
  await expect(web.tool.search(fixture.request)).rejects.toThrow(
    'permission changed',
  );
  expect(fixture.search).not.toHaveBeenCalled();
});

test.each(['after_source_reproof', 'at_provider_entry'] as const)(
  'shared Daily retains exact Settings permission until dispatch (%s)',
  async boundary => {
    await withMigratedDatabase(async ({ database }) => {
      await createRecordRepository(database).put(
        'health_observation',
        reportObservation,
      );
      const provider = reportProvider();
      const generate = jest.spyOn(provider, 'generate');
      const selected = selectedReportProvider(provider, true);
      const runId = 'settings-consent-synthetic';
      const reproof = jest.fn();
      let approved: OutboundProcessingRequest | undefined;
      let revoked = false;
      let checks = 0;
      const authorize = jest.fn(async (request: OutboundProcessingRequest) => {
        approved = request;
        return 'authorized' as const;
      });
      const isAuthorizationCurrent = jest.fn(
        (request: OutboundProcessingRequest) => {
          if (boundary === 'at_provider_entry' && ++checks === 2)
            revoked = true;
          return request === approved && !revoked;
        },
      );
      const reading: SqlDatabase = {
        async execute(sql, parameters) {
          const result = await database.execute(sql, parameters);
          if (
            approved &&
            sql.startsWith(
              'SELECT mutations, deletions FROM health_context_generation',
            )
          ) {
            reproof();
            if (boundary === 'after_source_reproof') revoked = true;
          }
          return result;
        },
        transaction: operation => database.transaction(operation),
      };
      const result = await createDailyReportService({
        database: reading,
        consent: { authorize, isAuthorizationCurrent },
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => runId,
        resolveSelected: async () => selected,
      })(reportRequest());

      expect(authorize).toHaveBeenCalledTimes(1);
      expect(reproof).toHaveBeenCalledTimes(1);
      expect(isAuthorizationCurrent).toHaveBeenCalledTimes(
        boundary === 'after_source_reproof' ? 1 : 2,
      );
      for (const [request] of isAuthorizationCurrent.mock.calls)
        expect(request).toBe(approved);
      expect(result).toEqual({ status: 'failed', code: 'consent_required' });
      expect(generate).not.toHaveBeenCalled();
      expect(await readAtomicReportPersistence(database, runId)).toEqual({
        heads: [],
        row: [],
      });
    });
  },
);
