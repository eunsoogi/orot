import { dailyTestConsent } from './dailyTestConsent';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { HealthObservationSchema } from '@orot/domain';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { createDailyReportService } from '../dailyReportService';
import { selectedTextProvider as selectedReportProvider } from '../../../providers/testSupport/selectedTextProvider';

/** Synthetic data exercises the production SQLite, service, and provider adapter boundaries. */
export const reportObservation = HealthObservationSchema.parse({
  id: 'synthetic-report-source',
  effectiveAt: '2035-01-01T01:00:00Z',
  recordedAt: '2035-01-01T01:00:00Z',
  ingestedAt: '2035-01-01T01:00:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  observationKind: 'measurement',
  concept: 'heart_rate',
  value: { kind: 'quantity', amount: 72, unit: 'count/min' },
});

export function reportProvider(response = '{"indexes":[0]}') {
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false },
    response: { text: response, toolCalls: [], finishReason: 'complete' },
  });
  // The fixture supplies a model result on the advertised shared graph wire.
  // Older direct model-unit tests still exercise the standalone request format.
  const generate = provider.generate.bind(provider);
  provider.generate = async request => {
    const result = await generate(request);
    if (
      !result.ok ||
      !request.messages.some(
        message =>
          message.role === 'system' &&
          typeof message.content === 'string' &&
          message.content.includes(
            'In the result value, copy supplied fact.index',
          ),
      )
    )
      return result;
    try {
      const value = JSON.parse(result.value.text);
      if (
        value &&
        typeof value === 'object' &&
        Object.hasOwn(value, 'indexes') &&
        !Object.hasOwn(value, 'type')
      )
        return {
          ok: true,
          value: {
            ...result.value,
            text: JSON.stringify({ type: 'result', value }),
          },
        };
    } catch {
      /* deliberately malformed fixture stays malformed */
    }
    return result;
  };
  return provider;
}

export { selectedReportProvider };

export function reportService(
  database: SqlDatabase,
  model: ReturnType<typeof reportProvider>,
  options: {
    remoteProcessing?: boolean;
    createRunId?: () => string;
    now?: () => string;
    authorize?: () => Promise<'authorized' | 'renewal_required'>;
  } = {},
) {
  return createDailyReportService({
    database,
    now: options.now ?? (() => '2035-01-01T12:00:00Z'),
    createRunId: options.createRunId ?? (() => 'synthetic-run'),
    resolveSelected: async () =>
      selectedReportProvider(model, options.remoteProcessing),
    consent: dailyTestConsent(options.authorize),
  });
}

export async function prepareReportDatabase(database: SqlDatabase) {
  await prepareBorrowedDatabase(database);
  await createRecordRepository(database).put(
    'health_observation',
    reportObservation,
  );
}

export function reportRequest(signal = new AbortController().signal) {
  return {
    timeZone: 'UTC',
    scope: {},
    mode: { kind: 'reuse_or_generate' as const },
    signal,
  };
}

// Match the actual generation snapshot read, whether or not SQLite has the
// canonical observation cohort indexes. Leave eligibility and history alone.
export function isRankedDailyObservationStatement(query: string) {
  return (
    /\b(?:FROM|CROSS JOIN) health_observations r\b/u.test(query) &&
    query.includes('ORDER BY CASE WHEN')
  );
}

/** Fails one SQL statement while keeping all surrounding operations on real SQLite. */
export function failTransactionQuery(
  database: SqlDatabase,
  matches: (query: string) => boolean,
  detail: string,
): SqlDatabase {
  return {
    execute: (query, parameters) => database.execute(query, parameters),
    transaction: operation =>
      database.transaction(tx =>
        operation({
          ...tx,
          async execute(query, parameters) {
            if (matches(query)) throw new Error(detail);
            return tx.execute(query, parameters);
          },
        }),
      ),
  };
}
