import {
  STORAGE_TABLES,
  localQueryTimestampKeyExpression,
} from '@orot/storage';

/**
 * Builds the `health_observation` diversity ranking subquery for first-page
 * term queries. When at least `limit + 1` rows match (`score > 0`), zero-score
 * rows can never enter the page, so their timestamp normalization, JSON concept
 * extraction, and window-sort work are skipped without changing results.
 */
export function buildPrunedObservationDiversitySql(input: {
  readonly scoreSql: string;
  readonly scopeSql: string;
  readonly limit: number;
}): string {
  const table = STORAGE_TABLES.health_observation.table;
  const matchedTime = localQueryTimestampKeyExpression('matched.effective_at');
  return `WITH positive AS MATERIALIZED (
      SELECT matched.id, matched.score,
        CASE WHEN matched.effective_at IS NULL THEN '' ELSE (${matchedTime}) END AS sort_time,
        json_extract(matched.payload_json, '$.concept') AS concept
      FROM (
        SELECT r.id, r.effective_at, r.payload_json, (${input.scoreSql}) AS score
        FROM ${table} r WHERE ${input.scopeSql}
      ) matched
      WHERE matched.score > 0
    ),
    enough(yes) AS MATERIALIZED (
      SELECT EXISTS (SELECT 1 FROM positive LIMIT 1 OFFSET ${input.limit})
    ),
    scored AS MATERIALIZED (
      SELECT id, score, sort_time, concept FROM positive
      UNION ALL
      SELECT matched.id, 0 AS score,
        CASE WHEN matched.effective_at IS NULL THEN '' ELSE (${matchedTime}) END AS sort_time,
        json_extract(matched.payload_json, '$.concept') AS concept
      FROM (
        SELECT r.id, r.effective_at, r.payload_json, (${input.scoreSql}) AS score
        FROM ${table} r
        WHERE NOT (SELECT yes FROM enough) AND ${input.scopeSql}
      ) matched
      WHERE matched.score = 0
    )
    SELECT id, score, sort_time, row_number() OVER (
      PARTITION BY concept ORDER BY score DESC, sort_time DESC, id ASC
    ) AS diversity_rank FROM scored`;
}
