import { stockSelectionFixture } from '../testSupport/healthSummarySyntheticSelection';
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

function held() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return { promise, release };
}

test.each(['storage acquisition', 'first document read'] as const)(
  'an expanded named summary retired during %s starts no later metadata read or save',
  async stage => {
    stockSelectionFixture();
    const ready = held();
    const resume = held();
    const topics = new Set<string>();
    let reads = 0;
    let appends = 0;
    const pending = runHealthSummaryGeneration({
      withDocument: false,
      topics: ['measurements'],
      reply: healthSummarySelections,
      scenario: {
        replaceDefaultRecords: seed,
        now,
        timeZone,
        historicalWindow: boundedWindow,
        stockSelection: true,
        invoke: namedSender(),
        read:
          read =>
          async (...args) => {
            args[1].forEach(topic => topics.add(topic));
            return read(...args);
          },
        async acquireStorage(database) {
          if (stage === 'storage acquisition') {
            ready.release();
            await resume.promise;
          }
          const storage = createSymptomSummaryStorage({
            execute: async (...args) => {
              const query = database.execute(...args);
              if (args[0].includes("'medical_document'")) {
                reads++;
                if (stage === 'first document read' && reads === 1) {
                  ready.release();
                  await resume.promise;
                }
              }
              return query;
            },
            transaction: work => database.transaction(work),
          });
          return {
            ...storage,
            async append(...args) {
              appends++;
              return storage.append(...args);
            },
          };
        },
      },
    });
    await Promise.race([
      ready.promise,
      pending.then(() => {
        throw new Error('Did not reach scoped save hold');
      }),
    ]);
    try {
      expect(topics.size).toBe(5);
      await providerSelectionStore.clear();
    } finally {
      resume.release();
    }
    const run = await pending;
    expect(run.outcome).toMatchObject({ failure: { kind: 'cancelled' } });
    expect(reads).toBe(stage === 'storage acquisition' ? 0 : 1);
    expect(appends).toBe(0);
    expect(run.saved).toEqual([]);
  },
);
