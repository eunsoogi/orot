import { recordMarkedDeleted, type SqlExecutor } from '@orot/storage';
import { checkedUpcomingCalendarAppointment } from '../agent/visitQuestions/appointmentFreshness';

function parsed(payload: unknown): unknown {
  try {
    return typeof payload === 'string' ? JSON.parse(payload) : undefined;
  } catch {
    return undefined;
  }
}

/** What Records hold now about a stored visit turn, read in the transaction of
 * its questions: whether a new generation accepts the visit, and which of the
 * questions are saved. A saved question keeps the id of its candidate, so a
 * question that was saved and then deleted counts as not saved. */
export async function readArchivedVisitState(
  tx: SqlExecutor,
  appointmentId: string,
  questionIds: readonly string[],
) {
  const visit = await tx.execute(
    `SELECT payload_json FROM appointments
     WHERE id = ? AND NOT (${recordMarkedDeleted('appointments.id', "'appointment'")})`,
    [appointmentId],
  );
  const saved = await tx.execute(
    `SELECT id FROM visit_questions
     WHERE id IN (SELECT value FROM json_each(?))
       AND CASE WHEN json_valid(payload_json)
         THEN json_extract(payload_json, '$.appointmentId') END = ?
       AND NOT (${recordMarkedDeleted('visit_questions.id', "'visit_question'")})`,
    [JSON.stringify(questionIds), appointmentId],
  );
  return {
    upcoming:
      checkedUpcomingCalendarAppointment(
        parsed(visit.rows[0]?.payload_json),
        new Date().toISOString(),
        appointmentId,
      ).kind === 'available',
    savedIds: new Set(saved.rows.map(row => row.id)),
  };
}
