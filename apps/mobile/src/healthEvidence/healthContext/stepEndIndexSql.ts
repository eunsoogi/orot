import { localQueryTimestampKeyExpression } from '@orot/storage';

export const stepEndIndexName = 'health_context_step_ends';
/** The end comes first: a read then opens only the entries that end after the
 * moment it asks about, not every step stored before it. */
export const stepEndIndexSql = `CREATE INDEX ${stepEndIndexName} ON health_observations (${localQueryTimestampKeyExpression(
  "json_extract(payload_json, '$.endedAt')",
)}, ${localQueryTimestampKeyExpression('effective_at')}) WHERE lower(json_extract(payload_json, '$.concept')) = 'step_count'`;
