import { localQueryTimestampKeyExpression } from '@orot/storage';
import { recentMaterialTimestampExpression } from './recentMaterialTimestamp';

/** Keep the browser's exact authored group revision separate from the recent-feed metadata. */
export function visitCatalogProjection(
  tables: ReadonlySet<unknown>,
  feed: boolean,
) {
  const clock =
    'coalesce(visit_questions.recorded_at,visit_questions.effective_at,visit_questions.ingested_at)';
  const rank = localQueryTimestampKeyExpression(
    recentMaterialTimestampExpression(clock),
  );
  const appointment =
    "json_extract(visit_questions.payload_json,'$.appointmentId')";
  const visibility = !feed
    ? ''
    : tables.has('visit_period_policy')
      ? "AND NOT EXISTS (SELECT 1 FROM visit_period_policy p WHERE p.question_id=visit_questions.id AND p.status='quarantined')"
      : "AND (json_type(payload_json,'$.healthContextSources') IS NULL OR json_array_length(payload_json,'$.healthContextSources')=0 AND json_type(payload_json,'$.healthContextSources')='array')";
  const versioned = !feed && tables.has('visit_question_revisions');
  // One ordered scan of authored membership and monotonic revisions. No question text,
  // source references or appointment body cross the database bridge.
  const versions = versioned
    ? `LEFT JOIN (SELECT appointment, CASE WHEN count(*)=count(revision)
        THEN json_group_array(json_array(id,revision)) END AS version
        FROM (SELECT CASE WHEN json_valid(q.payload_json)
          THEN json_extract(q.payload_json,'$.appointmentId') END AS appointment,
          q.id,v.revision FROM visit_questions q
          LEFT JOIN visit_question_revisions v ON v.question_id=q.id
          ORDER BY q.id COLLATE BINARY)
        GROUP BY appointment) versions ON versions.appointment=${appointment}`
    : '';
  const visits = `
    SELECT 'visit:'||${appointment} AS key,
      ${appointment} AS id,'visit' AS origin,'visit_questions' AS kind,
      ${feed ? clock : `MAX(${clock})`} AS createdAt,0 AS unavailable,
      ${versioned ? 'versions.version' : 'NULL'} AS removalVersion
      ${feed ? `,MAX(CASE WHEN julianday(${clock}) IS NOT NULL AND ${clock} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*' THEN ${rank} END) AS visitRank` : ''}
    FROM visit_questions ${versions}
    WHERE json_valid(payload_json) AND json_type(payload_json,'$.appointmentId')='text'
      AND length(${appointment})>0
      ${visibility}
      GROUP BY ${appointment}`;
  // SQLite's one MAX preserves the original fractional UTC stamp from the same ranked row.
  return feed
    ? `SELECT key,id,origin,kind,createdAt,unavailable,removalVersion FROM (${visits})`
    : visits;
}
