import type { SqlExecutor } from '@orot/storage';

/** Opening-only: match the malformed-JSON-safe predicate used by Recent's
 * Visit stamp reader without changing its appointment membership or order. */
export async function installRecentVisitStampIndex(tx: SqlExecutor) {
  await tx.execute(
    `CREATE INDEX IF NOT EXISTS main.visit_questions_recent_appointment_idx
      ON visit_questions ((CASE WHEN json_valid(payload_json)
        THEN json_extract(payload_json,'$.appointmentId') END), id COLLATE BINARY)`,
  );
}
