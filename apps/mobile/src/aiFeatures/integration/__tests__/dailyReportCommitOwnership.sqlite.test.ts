// The fixture substitutes only native Calendar and the fingerprint bridge.
import { calendarFixture } from '../testSupport/dailyReportCalendarTestFixture';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { EvidenceCandidateScope } from '../../../healthEvidence/evidenceCandidateScope';
import {
  atomicReportService,
  interleaveDailyReportSave,
  outside,
} from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { dailyReportAtomicSaveConsent } from '../testSupport/dailyReportAtomicSaveConsent';

test.each([
  ['calendar', 'active pointer'],
  ['calendar', 'final generation'],
  ['scope', 'active pointer'],
  ['scope', 'final generation'],
] as const)(
  'loss of %s at the %s boundary rolls back the replacement and prior invalidation',
  async (retired, boundary) => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      await prepareReportDatabase(connection.database);
      const previous = await atomicReportService(
        connection.database,
        reportProvider(),
        'previous',
        false,
        async () => 'authorized',
      )(reportRequest());
      expect(previous.status).toBe('completed');
      const native = retired === 'calendar' ? calendarFixture() : undefined;
      const scope: EvidenceCandidateScope = {};
      const repository = createRecordRepository(connection.database);
      const retire = () => {
        if (native) native.revoke();
        else Object.assign(scope, { sourceIds: [reportObservation.id] });
      };
      const race = interleaveDailyReportSave(connection.database, {
        async afterProof(read) {
          if (read <= 2)
            await repository.put(
              'health_observation',
              outside(`outside-${read}`),
            );
        },
        beforeWrite() {},
        didWrite(attempt) {
          expect(attempt).toBe(2);
          if (boundary === 'active pointer') retire();
        },
        afterFinalGeneration(attempt) {
          expect(attempt).toBe(2);
          if (boundary === 'final generation') retire();
        },
        didCommit() {},
      });
      const model = reportProvider();
      const generate = model.generate.bind(model);
      const dispatched = jest
        .spyOn(model, 'generate')
        .mockImplementation(async (...args) => {
          const response = await generate(...args);
          race.returned();
          return response;
        });
      const { selectionWitness } = dailyReportAtomicSaveConsent(false, false);
      const result = await atomicReportService(
        race.database,
        model,
        'replacement',
        false,
        async () => 'authorized',
        native,
        selectionWitness,
      )({
        ...reportRequest(),
        scope,
        mode: { kind: 'revise', expectedRunId: 'previous' },
      });
      expect(result).toMatchObject({
        status: 'failed',
        code:
          retired === 'scope'
            ? 'cancelled'
            : 'source_unconfirmed_after_dispatch',
      });
      expect(dispatched).toHaveBeenCalledTimes(1);
      expect(race.observations()).toEqual({
        reads: 2,
        saveAttempts: 2,
        writes: 1,
      });
      expect(
        (
          await connection.database.execute(
            'SELECT active_run_id FROM daily_report_heads',
          )
        ).rows,
      ).toEqual([{ active_run_id: 'previous' }]);
      expect(
        (
          await connection.database.execute(
            'SELECT id FROM symptom_summary_runs',
          )
        ).rows,
      ).toEqual([{ id: 'previous' }]);
      expect(
        (
          await connection.database.execute(
            'SELECT id FROM conversation_invalid_summaries',
          )
        ).rows,
      ).toEqual([]);
      expect(native?.listeners.size ?? 0).toBe(0);
    } finally {
      connection.close();
    }
  },
);
