import type { SqlDatabase, SqlValue } from '@orot/storage';
import type { GeneratedReportKind, GeneratedReportRow } from './types';

export function isConversationMaterialKind(kind: GeneratedReportKind) {
  return kind === 'possibilities' || kind === 'health_pattern';
}

// Health Pattern Finder has always committed a request and an answer together.
// Older archives without checkpoints can still contain Disease Possibilities.
const completedPattern = `
  WHEN json_type(a.result_json,'$.entryIntent') IS NULL
    AND json_type(a.result_json,'$.submittedInput') IS NULL
    AND json_type(a.result_json,'$.treatmentContext') IS NULL
    AND json_type(a.result_json,'$.possibilityOriginal') IS NULL
    AND json_type(a.result_json,'$.possibilityOverviewOriginal') IS NULL
    AND json_type(a.result_json,'$.healthPattern')='object'
    AND json_extract(a.result_json,'$.healthPattern.status') IN ('ready','no-meaningful-difference')
    AND json_extract(a.result_json,'$.id')=a.id
    AND json_extract(a.result_json,'$.sessionId')=a.session_id
    AND json_extract(a.result_json,'$.createdAt')=a.created_at
    AND EXISTS (
      SELECT 1 FROM conversation_requests r
      JOIN conversation_completions c ON c.request_id=r.id AND c.message_id=a.id AND c.session_id=a.session_id
      WHERE r.id=a.id AND r.session_id=a.session_id AND r.session_version=s.version
        AND r.created_at=a.created_at AND r.status='completed'
        AND r.question=json_extract(a.result_json,'$.question')
    )
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=a.session_id)
    THEN 'health_pattern'`;

/** A single metadata discriminator for listing, tapping, reading and deleting.
 * Keep JSON inspection inside SQLite and never project the stored content.
 * A closed answer keeps its kind, so that Records can list it as unavailable
 * and the person can delete it. The kind alone never allows reading the text:
 * every reader also has to refuse a mark in `conversation_invalid_parents`. */
export function conversationMaterialKind(tables?: ReadonlySet<SqlValue>) {
  const patterns =
    !tables ||
    [
      'conversation_requests',
      'conversation_completions',
      'conversation_artifact_removed_sessions',
    ].every(table => tables.has(table));
  return `CASE WHEN json_valid(a.result_json) THEN CASE
    WHEN json_extract(a.result_json,'$.status')='complete'
    AND json_type(a.result_json,'$.healthSummary') IS NULL
    AND json_type(a.result_json,'$.dailyReport') IS NULL
    AND json_type(a.result_json,'$.visitQuestions') IS NULL
    THEN CASE
      WHEN json_extract(a.result_json,'$.entryIntent')='possibilities'
        AND json_type(a.result_json,'$.healthPattern') IS NULL
         AND json_type(a.result_json,'$.possibilityConversationOnly') IS NULL THEN 'possibilities'
      ${patterns ? completedPattern : ''}
    END END END`;
}

/** Recheck the selected kind, saved identity and current session in one read.
 * An answer that was closed after it was saved gives no lease: its row may have
 * been rewritten, so its text is not known to be the saved one. */
export async function readConversationMaterialLease(
  database: SqlDatabase,
  row: GeneratedReportRow,
) {
  const lease = await database.execute(
    `SELECT a.session_id, s.version,
       CASE WHEN json_valid(a.result_json) THEN json_type(a.result_json, '$.possibilityOriginal') END AS typed_original
       FROM conversation_artifacts a
       JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
       WHERE a.id = ? AND a.created_at = ? AND (${conversationMaterialKind()})=?
         AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id=a.id)`,
    [row.id, row.createdAt, row.kind],
  );
  const sessionId = lease.rows[0]?.session_id;
  const sessionVersion = lease.rows[0]?.version;
  if (
    typeof sessionId !== 'string' ||
    typeof sessionVersion !== 'number' ||
    !Number.isSafeInteger(sessionVersion) ||
    sessionVersion < 0
  )
    return null;
  return {
    sessionId,
    sessionVersion,
    typed: lease.rows[0]?.typed_original != null,
  };
}
