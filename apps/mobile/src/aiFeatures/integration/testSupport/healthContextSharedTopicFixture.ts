import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { createRecordRepository } from '@orot/storage';
import {
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { ensureHealthContextGeneration } from '../../../healthEvidence/healthContext/generation';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  createHealthContextReader,
  type HealthContextReader,
} from '../../../healthEvidence/healthContext/reader';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

export const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-06T00:00:00Z',
  timeZone: 'Asia/Seoul',
};
export const quantityStatement = 'sensor_counts AS';
const ingestedAt = '2026-10-20T00:00:00Z';

export function request(
  input: EvidenceSearchRequest['input'],
  overrides: Partial<EvidenceSearchRequest> = {},
): EvidenceSearchRequest {
  return {
    input: { window, ...input },
    operationRunId: 'synthetic',
    operationKey: 'shared-topic-read',
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: 8,
    maxPayloadBytes: 200_000,
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** Counts the database work of one call without changing it. */
function counted(database: SqlDatabase) {
  const counts = { transactions: 0, quantityStatements: 0, statements: 0 };
  let onStatement:
    ((sql: string, tx: SqlExecutor) => Promise<void>) | undefined;
  const observe = async (sql: string, executor: SqlExecutor) => {
    counts.statements += 1;
    if (sql.includes(quantityStatement)) counts.quantityStatements += 1;
    await onStatement?.(sql, executor);
  };
  const wrapped: SqlDatabase = {
    async execute(sql, parameters) {
      await observe(sql, database);
      return database.execute(sql, parameters);
    },
    transaction(operation) {
      counts.transactions += 1;
      return database.transaction(tx =>
        operation({
          ...tx,
          async execute(sql, parameters) {
            await observe(sql, tx);
            return tx.execute(sql, parameters);
          },
        }),
      );
    },
  };
  return {
    database: wrapped,
    counts,
    reset() {
      counts.transactions = 0;
      counts.quantityStatements = 0;
      counts.statements = 0;
    },
    intercept(next: typeof onStatement) {
      onStatement = next;
    },
  };
}

async function seed(database: SqlDatabase, sparse = false) {
  await prepareBorrowedDatabase(database);
  const records = createRecordRepository(database);
  const put = (id: string, concept: string, at: string, extra = {}) =>
    records.put('health_observation', {
      ...healthObservation(id, concept, at),
      ingestedAt,
      ...extra,
    });
  await put('heart-a', 'heart_rate', '2026-10-01T01:00:00Z', {
    endedAt: '2026-10-01T01:00:30Z',
  });
  await put('heart-b', 'heart_rate', '2026-10-02T03:10:00Z', {
    value: { kind: 'quantity', amount: 131.5, unit: 'count/min' },
  });
  await put('heart-c', 'heart_rate', '2026-10-03T15:30:00Z', {
    value: { kind: 'quantity', amount: 64, unit: 'count/min' },
  });
  if (sparse) return;
  await put('workout', 'workout_duration', '2026-10-02T03:00:00Z', {
    endedAt: '2026-10-02T03:45:00Z',
    value: { kind: 'quantity', amount: 45, unit: 'min' },
  });
  await put(
    'healthkit:restingHeartRate:derived',
    'resting_heart_rate',
    '2026-10-02T05:00:00Z',
    {
      value: { kind: 'quantity', amount: 58, unit: 'count/min' },
    },
  );
  await put('systolic', 'blood pressure systolic', '2026-10-02T08:00:00Z');
  await put('diastolic', 'blood pressure diastolic', '2026-10-02T08:00:00Z');
  await put('weight', 'weight', '2026-10-04T23:00:00Z');
  for (const [sensor, amount] of [
    ['phone', 1234.5],
    ['watch', 987],
  ] as const) {
    const record = healthObservation(
      `steps-${sensor}`,
      'step_count',
      '2026-10-03T02:00:00Z',
    );
    await records.put('health_observation', {
      ...record,
      ingestedAt,
      provenance: {
        ...record.provenance,
        source: { system: 'healthkit', sourceIdentifier: sensor },
      },
      value: { kind: 'quantity', amount, unit: 'count' },
    });
  }
  for (const [id, start, end, stage] of [
    ['core', '2026-10-02T14:00:00Z', '2026-10-02T16:00:00Z', '3'],
    ['deep', '2026-10-02T15:30:00Z', '2026-10-02T17:00:00Z', '4'],
    ['awake', '2026-10-02T16:30:00Z', '2026-10-02T16:45:00Z', '2'],
  ] as const) {
    await put(id, 'sleep', start, {
      endedAt: end,
      observationKind: 'other',
      value: { kind: 'text', text: stage },
    });
  }
  await records.put(
    'medication_definition',
    medicationDefinition('medication-1', '2026-09-01T00:00:00Z'),
  );
  await records.put('dose_event', {
    ...importedDoseEvent('dose-1', '2026-10-01T22:00:00Z', 'taken'),
    ingestedAt,
  });
  await records.put('dose_event', {
    ...importedDoseEvent('dose-2', '2026-10-03T22:00:00Z', 'skipped'),
    ingestedAt,
  });
  const symptom = healthObservation(
    'symptom',
    'heart_rate',
    '2026-10-04T02:00:00Z',
  );
  await records.put('symptom_entry', {
    status: 'active',
    id: symptom.id,
    effectiveAt: symptom.effectiveAt,
    ingestedAt,
    provenance: symptom.provenance,
    reviewState: symptom.reviewState,
    recordedAt: symptom.effectiveAt,
    description: 'Synthetic headache',
    severity: 3,
  });
}

/** The path on main: one reader call per topic, without a shared read. */
const oneReadPerTopic =
  (read: HealthContextReader): HealthContextReader =>
  (...args) =>
    read(...args);

export async function call(
  database: SqlDatabase,
  input: EvidenceSearchRequest['input'],
  options: {
    shared: boolean;
    feature?: 'disease' | 'rag';
    request?: Partial<EvidenceSearchRequest>;
  },
) {
  const base = createHealthContextReader(database);
  const read = options.shared ? base : oneReadPerTopic(base);
  const registry = new LocalEvidenceReferenceRegistry();
  const tool = createHealthContextTool(
    read,
    registry,
    options.feature ?? 'rag',
    (options.feature ?? 'rag') === 'rag',
    async () => window,
  );
  const result = await tool.search(request(input, options.request));
  // Aliases hide the saved references, so compare those too.
  const references =
    'items' in result
      ? result.items.map(item => registry.resolve(item))
      : undefined;
  return { json: JSON.stringify({ result, references }), read: base };
}

export async function fixture(sparse = false) {
  const opened = createHealthEvidenceTestDatabase();
  await seed(opened.database, sparse);
  // Install the generation catalog once, so the counts below show only aggregation.
  await ensureHealthContextGeneration(opened.database);
  return { ...counted(opened.database), close: opened.close };
}
