import { stockSelectionFixture } from '../testSupport/healthSummarySyntheticSelection';
import type { SqlDatabase } from '@orot/storage';
import {
  APPLE_PCC_MODEL_ID,
  APPLE_PCC_PROVIDER_ID,
} from '../../../providers/selection/privateCloudCompute';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { runHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationHarness';
import {
  boundedWindow,
  namedSender,
  now,
  seed,
  timeZone,
} from '../testSupport/healthSummaryRecentCoverageFixture';
import { healthSummarySelections } from '../testSupport/healthSummarySelectionReply';

test.each([
  'session-retired',
  'selection-cleared',
  'model-changed',
  'unchanged-stock-no-witness',
] as const)(
  'a real first-write failure cannot carry expanded data into an unowned retry: %s',
  async mode => {
    const stock = mode === 'unchanged-stock-no-witness';
    if (!stock) stockSelectionFixture();
    let sql: SqlDatabase | undefined;
    let reads = 0;
    let afterInitialReads = -1;
    let hadRetry = false;
    let retriedResult: unknown;
    const run = await runHealthSummaryGeneration({
      withDocument: false,
      topics: ['measurements'],
      reply: healthSummarySelections,
      scenario: {
        now,
        timeZone,
        historicalWindow: boundedWindow,
        stockSelection: !stock,
        async replaceDefaultRecords(database) {
          sql = database;
          await seed(database);
          await createSymptomSummaryStorage(database).list();
          await database.execute(`CREATE TRIGGER refuse_first_summary
            BEFORE INSERT ON symptom_summary_runs BEGIN
              SELECT RAISE(ABORT, 'Synthetic first-write refusal');
            END`);
        },
        read:
          read =>
          async (...args) => {
            reads++;
            return read(...args);
          },
        async invoke(service) {
          // namedSender completes and disposes the actual Session; there is
          // no route owner to lend to an escaped save Retry after that point.
          const outcome = await namedSender()(service);
          if ('failure' in outcome) throw new Error(JSON.stringify(outcome));
          expect(outcome.result.analysis.savedSummary).toMatchObject({
            status: 'failed',
          });
          expect(await createSymptomSummaryStorage(sql!).list()).toHaveLength(
            0,
          );
          await sql!.execute('DROP TRIGGER refuse_first_summary');
          if (mode === 'selection-cleared')
            await providerSelectionStore.clear();
          if (mode === 'model-changed')
            await providerSelectionStore.save({
              providerId: APPLE_PCC_PROVIDER_ID,
              modelId: APPLE_PCC_MODEL_ID,
            });
          afterInitialReads = reads;
          const retry = outcome.retry;
          hadRetry = typeof retry === 'function';
          if (retry) retriedResult = await retry();
          return outcome;
        },
      },
    });
    if (!stock) {
      expect({
        hadRetry,
        extraSourceReads: reads - afterInitialReads,
        stored: run.saved.length,
        retried: retriedResult === undefined ? undefined : 'returned',
      }).toEqual({
        hadRetry: false,
        extraSourceReads: 0,
        stored: 0,
        retried: undefined,
      });
    } else {
      expect(hadRetry).toBe(true);
      expect(reads).toBeGreaterThan(afterInitialReads);
      expect(run.saved).toHaveLength(1);
      expect(retriedResult).toMatchObject({
        analysis: { savedSummary: { status: 'saved' } },
      });
    }
  },
);
