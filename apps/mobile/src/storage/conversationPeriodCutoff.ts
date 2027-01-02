import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import {
  parseHealthContextScope,
  type HealthContextScope,
} from '../healthEvidence/healthContext/scope';
import { persistedPeriodTopics } from './measurementPeriodTopic';

export const waitingPeriodVersions = 'conversation_waiting_period_versions';

/** New snapshots retain individual read generations even when a later tool
 * rereads the same window. Legacy rows have only the window and cutoff. */
export const waitingPeriodReads = `(
  SELECT artifact_id, topic, from_key, to_key, nullif(data_available_through_key, '') AS data_available_through_key, read_mutation FROM ${waitingPeriodVersions}
  UNION ALL SELECT artifact_id, topic, from_key, to_key, data_available_through_key, NULL FROM conversation_waiting_periods
)`;

interface PeriodCutoff {
  topic: string;
  from: string;
  to: string;
  cutoff: string | null;
}

/** The stored periods of one scope, one for each topic. */
export function conversationPeriods(
  scope: HealthContextScope,
  measurementKinds?: readonly string[],
): PeriodCutoff[] {
  const from = localQueryTimestampKey(scope.window.fromInclusive);
  const to = localQueryTimestampKey(scope.window.toExclusive);
  const cutoff = scope.window.dataAvailableThrough
    ? localQueryTimestampKey(scope.window.dataAvailableThrough)
    : null;
  return persistedPeriodTopics(scope, measurementKinds).map(topic => ({
    topic,
    from,
    to,
    cutoff,
  }));
}

/** Multiple sources may share a period; an unbounded contributor must never acquire a cutoff. */
export async function appendConversationPeriod(
  tx: SqlExecutor,
  artifactId: string,
  scope: HealthContextScope,
  table:
    | 'conversation_artifact_periods'
    | 'conversation_voice_delivery_periods'
    | 'conversation_waiting_periods' = 'conversation_artifact_periods',
  measurementKinds?: readonly string[],
  mutationGeneration?: number,
): Promise<void> {
  for (const p of conversationPeriods(scope, measurementKinds)) {
    if (
      table === 'conversation_waiting_periods' &&
      mutationGeneration !== undefined
    ) {
      await tx.execute(
        `INSERT OR IGNORE INTO ${waitingPeriodVersions}
        (artifact_id, topic, from_key, to_key, data_available_through_key, read_mutation)
        VALUES (?, ?, ?, ?, ?, ?)`,
        [artifactId, p.topic, p.from, p.to, p.cutoff ?? '', mutationGeneration],
      );
      continue;
    }
    await tx.execute(
      `INSERT INTO ${table}
        (artifact_id, topic, from_key, to_key, data_available_through_key)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (artifact_id, topic, from_key, to_key) DO UPDATE SET
        data_available_through_key = CASE
          WHEN ${table}.data_available_through_key IS NULL
            OR excluded.data_available_through_key IS NULL THEN NULL
          ELSE max(${table}.data_available_through_key,
            excluded.data_available_through_key) END`,
      [artifactId, p.topic, p.from, p.to, p.cutoff],
    );
  }
}

function historicalPeriods(serialized: unknown): PeriodCutoff[] {
  if (typeof serialized !== 'string') return [];
  try {
    const value: unknown = JSON.parse(serialized);
    if (!value || typeof value !== 'object' || !('sources' in value)) return [];
    if (!Array.isArray(value.sources)) return [];
    const groups = new Map<string, PeriodCutoff>();
    for (const source of value.sources) {
      if (!source || typeof source !== 'object') return [];
      if (source.kind !== 'health_context_period') continue;
      const scope = parseHealthContextScope(source.scope);
      // Ambiguous historical metadata retains the old conservative invalidation policy.
      if (!scope) return [];
      const kinds = Array.isArray(source.measurementKinds)
        ? source.measurementKinds.filter(
            (kind: unknown): kind is string => typeof kind === 'string',
          )
        : undefined;
      for (const next of conversationPeriods(scope, kinds)) {
        const key = JSON.stringify([next.topic, next.from, next.to]);
        const prior = groups.get(key);
        if (prior) {
          next.cutoff =
            prior.cutoff === null || next.cutoff === null
              ? null
              : prior.cutoff > next.cutoff
                ? prior.cutoff
                : next.cutoff;
        }
        groups.set(key, next);
      }
    }
    return [...groups.values()];
  } catch {
    return [];
  }
}

/** Add snapshot metadata without rewriting answers or weakening unknown legacy dependencies.
 * The caller owns the schema transaction, so column addition and backfill commit together.
 */
export async function ensureConversationPeriodCutoff(
  tx: SqlExecutor,
): Promise<void> {
  const columns = await tx.execute(
    'PRAGMA table_info(conversation_artifact_periods)',
  );
  if (columns.rows.some(row => row.name === 'data_available_through_key'))
    return;
  await tx.execute(
    'ALTER TABLE conversation_artifact_periods ADD COLUMN data_available_through_key TEXT',
  );
  // Bounded pages avoid materializing the complete retained conversation history at once.
  let after: string | null = null;
  for (;;) {
    const page = await tx.execute(
      `SELECT id, result_json FROM conversation_artifacts
        WHERE (? IS NULL OR id > ?) AND EXISTS
          (SELECT 1 FROM conversation_artifact_periods p WHERE p.artifact_id = id)
        ORDER BY id LIMIT 100`,
      [after, after],
    );
    if (!page.rows.length) return;
    for (const row of page.rows) {
      for (const p of historicalPeriods(row.result_json)) {
        if (p.cutoff === null) continue;
        await tx.execute(
          `UPDATE conversation_artifact_periods SET data_available_through_key = ?
            WHERE artifact_id = ? AND topic = ? AND from_key = ? AND to_key = ?`,
          [p.cutoff, row.id, p.topic, p.from, p.to],
        );
      }
    }
    after = page.rows[page.rows.length - 1]!.id as string;
  }
}

/** Install the cited periods of saved answers and their lookup by record kind and time. */
export async function setupConversationPeriods(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifact_periods (artifact_id TEXT NOT NULL, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL, PRIMARY KEY (artifact_id, topic, from_key, to_key))',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_artifact_periods_scope ON conversation_artifact_periods (topic, from_key, to_key)',
  );
  await ensureConversationPeriodCutoff(tx);
}
