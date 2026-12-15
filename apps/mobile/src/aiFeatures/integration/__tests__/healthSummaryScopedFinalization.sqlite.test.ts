import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
// Bounded private Summary runs through the production graph and only a synthetic model/SQLite fixture.
import { healthSummarySelections as selections } from '../testSupport/healthSummarySelectionReply';
import { runHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationHarness';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalStorage: async () =>
    jest
      .requireActual<
        typeof import('../testSupport/healthSummaryGenerationHarness')
      >('../testSupport/healthSummaryGenerationHarness')
      .currentHarnessRecords(),
}));

const env: Record<string, string | undefined> =
  jest.requireActual('node:process').env;
const modelMs = Number(env.OROT_HEALTH_SUMMARY_MODEL_MS ?? 0);

function sections(
  outcome: Awaited<ReturnType<typeof runHealthSummaryGeneration>>['outcome'],
) {
  if ('failure' in outcome) throw new Error(JSON.stringify(outcome.failure));
  return outcome.result.analysis.hypotheses;
}

const providers = ['on-device'] as const;

async function seedAdditionalRecords(
  database: Parameters<
    NonNullable<
      Parameters<typeof runHealthSummaryGeneration>[0]['seedAdditionalRecords']
    >
  >[0],
) {
  const at = '2026-11-25T02:00:00Z';
  await createRecordRepository(database).transaction(writer =>
    writer.put('health_observation', {
      ...healthObservation(
        'synthetic-analysis-sleep',
        'HKCategoryTypeIdentifierSleepAnalysis',
        at,
        'healthkit',
        'imported',
        '2026-11-25T09:00:00Z',
      ),
      ingestedAt: at,
    }),
  );
}

test.each(providers)(
  'legacy 4096 saves both typed local sources and restores exact citations (%s)',
  async provider => {
    const run = await runHealthSummaryGeneration({
      provider,
      withDocument: false,
      extraDocuments: { count: 0 },
      topics: ['activity', 'sleep'],
      reopen: true,
      seedAdditionalRecords,
      reply: selections,
      modelMs,
    });
    const shown = sections(run.outcome);
    expect(shown).toHaveLength(2);
    expect(JSON.stringify(shown)).toContain('72');
    expect(shown.some(item => item.title.includes('수면'))).toBe(true);
    expect(run.restored?.analysis.hypotheses).toEqual(shown);
    expect(run.modelCalls).toBe(4);
    expect(run.saved).toHaveLength(1);
  },
);

test.each(['foreign', 'cancelled'] as const)(
  'legacy 4096 rejects an incomplete %s group (on-device)',
  async mode => {
    const cancelled = new AbortController();
    const prior: string[] = [];
    let modelGroups = 0;
    const run = await runHealthSummaryGeneration({
      provider: 'on-device',
      withDocument: false,
      topics: ['activity', 'sleep'],
      seedAdditionalRecords,
      scenario: {
        invoke: service =>
          service(
            { question: '걸음 수와 수면 기록을 요약해 줘' },
            cancelled.signal,
          ),
      },
      reply: (schema, allowed) => {
        const reply = selections(schema, allowed);
        if (modelGroups++ === 0) {
          prior.push(...reply.citations);
          return reply;
        }
        if (mode === 'cancelled') cancelled.abort();
        return mode === 'foreign' ? { ...reply, citations: prior } : reply;
      },
    });
    expect(modelGroups).toBe(2);
    expect('failure' in run.outcome).toBe(true);
    expect(run.saved).toHaveLength(0);
    expect(run.reopened).toBeNull();
  },
);
