import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import { prepareUnrelatedReportWrites } from '../testSupport/unrelatedReportWrites';
import { installConversationExecution } from '../../../../test-support/installConversationExecution';
import { canonicalFixture } from '../../../storage/testSupport/scopedDerivedCounterFixture';
import {
  inside,
  outside as counterSeedOutside,
} from '../../../storage/testSupport/scopedMutationWitnessFixture';
import { prepareDailyReportGeneration } from '../../../healthEvidence/healthContext/dailyReportGenerationPreparation';
import { dailyReportAtomicSaveConsent } from '../testSupport/dailyReportAtomicSaveConsent';
import {
  atomicReportService,
  edited,
  outside,
  readAtomicReportPersistence,
} from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  reportObservation,
  reportProvider,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

const changes = [
  'unchanged',
  'outside-edit',
  'outside-delete',
  'outside-add',
  'other-turn',
  'saved-memory',
  'inside-edit',
  'inside-delete',
  'inside-aba',
  'inside-add',
  'unknown-schema',
] as const;
test.each(
  [false, true].flatMap(remote =>
    changes.map(change => [remote, change] as const),
  ),
)(
  'stock Daily shared generation and writer settle the exact disclosed scope (remote=%s, %s)',
  async (remote, change) => {
    const f = await canonicalFixture();
    const restore = installConversationExecution();
    try {
      // The shared counter fixture intentionally uses self-parent provenance.
      // It is not remotely admissible Daily evidence. Retire those unrelated
      // synthetic rows using the actual repository before the report read.
      await f.repository.delete('health_observation', inside.id);
      await f.repository.delete('health_observation', counterSeedOutside.id);
      const unrelated = outside('outside-report-day');
      await f.repository.put('health_observation', reportObservation);
      await f.repository.put('health_observation', unrelated);
      const writers = await prepareUnrelatedReportWrites(f.database);
      await prepareDailyReportGeneration(f.database);
      const model = reportProvider();
      const generate = model.generate.bind(model);
      const dispatched = jest
        .spyOn(model, 'generate')
        .mockImplementation(async (...args) => {
          const response = await generate(...args);
          if (change === 'outside-edit')
            await f.repository.put('health_observation', {
              ...unrelated,
              value: edited.value,
            });
          if (change === 'outside-delete')
            await f.repository.delete('health_observation', unrelated.id);
          if (change === 'outside-add')
            await f.repository.put('health_observation', {
              ...unrelated,
              id: 'outside-new',
            });
          if (change === 'inside-add')
            await f.repository.put('health_observation', {
              ...reportObservation,
              id: 'inside-new',
            });
          if (change === 'other-turn') await writers.turn();
          if (change === 'saved-memory') await writers.memory();
          if (change === 'unknown-schema')
            await f.database.execute(
              'CREATE TABLE synthetic_unknown_scope (id TEXT)',
            );
          if (change === 'inside-edit' || change === 'inside-aba')
            await f.repository.put('health_observation', edited);
          if (change === 'inside-aba')
            await f.repository.put('health_observation', reportObservation);
          if (change === 'inside-delete')
            await f.repository.delete(
              'health_observation',
              reportObservation.id,
            );
          return response;
        });
      const consent = dailyReportAtomicSaveConsent(false, remote);
      const result = await atomicReportService(
        f.database,
        model,
        'scoped-candidate',
        remote,
        consent.auth,
        undefined,
        consent.selectionWitness,
        consent.live,
      )(reportRequest());
      if (dispatched.mock.calls.length !== 1) {
        throw Error(
          JSON.stringify({
            remote,
            status: result.status,
            code: result.status === 'failed' ? result.code : null,
            authorizations: consent.auth.mock.calls.length,
            dispatches: dispatched.mock.calls.length,
          }),
        );
      }
      expect(dispatched).toHaveBeenCalledTimes(1);
      const stored = await readAtomicReportPersistence(
        f.database,
        'scoped-candidate',
      );
      if (change.startsWith('inside') || change === 'unknown-schema') {
        expect(result.status).toBe('failed');
        if (change.startsWith('inside') && result.status === 'failed')
          expect(dailyReportConversationFailure(result.code)).toEqual({
            status: 'failure',
            kind: 'stale_evidence',
          });
        expect(stored).toEqual({ heads: [], row: [] });
      } else {
        expect(result.status).toBe('completed');
        if (result.status !== 'completed')
          throw Error('Expected the real saved report.');
        const reopened = await createDailyReportStorage(f.database).lookup(
          result.context.identity,
        );
        expect(reopened).toMatchObject({
          status: 'saved',
          runId: 'scoped-candidate',
          report: result.report,
        });
        if (reopened.status !== 'saved')
          throw Error(
            'The canonical saved reader could not reopen the report.',
          );
        expect(
          reopened.lineage.some(
            source => source.recordId === reportObservation.id,
          ),
        ).toBe(true);
        expect(stored).toEqual({
          heads: [{ active_run_id: 'scoped-candidate' }],
          row: [{ id: 'scoped-candidate' }],
        });
      }
      const source = await f.database.execute(
        'SELECT id FROM health_observations WHERE id = ?',
        [reportObservation.id],
      );
      expect(source.rows).toEqual(
        change === 'inside-delete' ? [] : [{ id: reportObservation.id }],
      );
    } finally {
      restore();
      f.close();
    }
  },
);
