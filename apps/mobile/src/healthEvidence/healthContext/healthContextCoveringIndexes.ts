import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';

const concept = "json_extract(payload_json, '$.concept')";
const normalizedConcept = `lower(${concept})`;
const time = localQueryTimestampKeyExpression('effective_at');
const ingestion = localQueryTimestampKeyExpression('ingested_at');
const kind = "json_extract(payload_json, '$.observationKind')";
const unit = "json_extract(payload_json, '$.value.unit')";
const amount = "json_extract(payload_json, '$.value.amount')";
const sensor =
  "COALESCE(json_extract(payload_json, '$.provenance.source.sourceIdentifier'), json_extract(payload_json, '$.provenance.origin')) || ':' || COALESCE(json_extract(payload_json, '$.provenance.source.productType'), json_extract(payload_json, '$.provenance.source.device.model'), '')";
const valueChecks = [
  "json_extract(payload_json, '$.value.kind')",
  "json_type(payload_json, '$.value.amount')",
  "json_type(payload_json, '$.value.unit')",
];

const heart = [
  concept,
  time,
  localQueryTimestampKeyExpression("json_extract(payload_json, '$.endedAt')"),
  ingestion,
  kind,
  unit,
  amount,
  sensor,
  ...valueChecks,
  'id',
];

export const healthObservationTimeIndex = {
  name: 'health_context_observation_time',
  definition: `health_context_observation_time ON health_observations (${time})`,
};
export const healthObservationIntervalCoveringIndex = {
  name: 'health_context_heart_covering',
  definition: `health_context_heart_covering ON health_observations (${heart.join(', ')})`,
};

/** The rows `r` as the named index lists them. Without the index, for example
 * before its first creation, `undefined`: naming it would fail the read. */
export async function observationsThrough(executor: SqlExecutor, name: string) {
  const { rows } = await executor.execute(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND name = '${name}'`,
  );
  return rows.length === 1
    ? `health_observations r INDEXED BY ${name}`
    : undefined;
}

/** The rows `r` of a read over a few days that shows more than it compares.
 * SQLite prefers the narrow time index and then opens every row; this one
 * opens only the rows whose text the read asks for. */
export const healthObservationDays = (executor: SqlExecutor) =>
  observationsThrough(executor, 'health_context_observation_covering');

/** The rows `r` of a read that asks for one concept without a lower start
 * bound. Left alone, SQLite seeks these by time and decodes every older record
 * of every kind; this index reads only the entries of the asked concept.
 * Put the start and end keys first in WHERE: SQLite checks conditions in their
 * written order, so older entries then end in the index without a row read. */
export async function healthObservationIntervals(executor: SqlExecutor) {
  return (
    (await observationsThrough(
      executor,
      healthObservationIntervalCoveringIndex.name,
    )) ?? 'health_observations r'
  );
}

/** First uncached reports otherwise fetch and parse every admitted payload even
 * after the timestamp seek. These scalar-only covering indexes let SQLite read
 * the same query inputs from its own index pages, not a retained report cache.
 * INSERT/UPDATE/DELETE maintain them transactionally in the same protected DB.
 * Queries, stale-source guards, cutoffs, sorting and all samples stay unchanged.
 * Separate time/concept prefixes serve generic quantities and heart intervals;
 * existing narrow indexes remain available to other readers. Creation is a
 * one-time derived-index cost, distinct from later cold restoration timing.
 */
export async function ensureHealthContextCoveringIndexes(
  executor: SqlExecutor,
): Promise<void> {
  const quantities = [
    time,
    ingestion,
    kind,
    normalizedConcept,
    ...valueChecks,
    unit,
    amount,
    sensor,
    'id',
    'effective_at',
  ];
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS health_context_observation_covering ON health_observations (${quantities.join(', ')})`,
  );
  // The activity family needs concept first for its IN seeks. Limit the
  // covering copy to the same case-normalized concepts admitted by that query.
  const activity = [
    normalizedConcept,
    ...quantities.filter(column => column !== normalizedConcept),
  ];
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS health_context_activity_covering ON health_observations (${activity.join(', ')}) WHERE ${normalizedConcept} IN ('step_count', 'workout_duration')`,
  );
  await executor.execute(
    `CREATE INDEX IF NOT EXISTS ${healthObservationIntervalCoveringIndex.definition}`,
  );
}
