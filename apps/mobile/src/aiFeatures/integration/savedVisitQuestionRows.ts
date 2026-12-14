import { VisitQuestionSchema } from '@orot/domain';
import type { AppointmentQuestionRecord } from './savedVisitQuestionValidation';
import type { ReadableRecordRepository } from '../../storage/readableRecordList';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

/** Report a same-schema DTO mismatch only when the strict reader found no
 * error other than unknown keys. We never substitute a permissive parse:
 * unsupported fields may change the meaning of evidence or retention. */
function hasUnsupportedSavedQuestionFields(raw: unknown): boolean {
  const parsed = VisitQuestionSchema.safeParse(raw);
  return (
    !parsed.success &&
    parsed.error.issues.length > 0 &&
    parsed.error.issues.every(issue => issue.code === 'unrecognized_keys')
  );
}

/** The saved questions of one appointment. A row another appointment's
 * older build wrote that no longer parses does not fail this list (#3150);
 * an unparseable row of this appointment is reported as invalid, never as a
 * storage failure to retry. */
export async function listAppointmentQuestionRows(
  records: ReadableRecordRepository,
  appointmentId: string,
): Promise<AppointmentQuestionRecord[]> {
  const readable = records.listReadable?.bind(records);
  const rows = readable
    ? await readable('visit_question').then(
        ({ records: parsed, unreadable }) => {
          const ownUnreadable = unreadable.filter(
            raw =>
              (raw as { appointmentId?: unknown } | null)?.appointmentId ===
              appointmentId,
          );
          if (ownUnreadable.length > 0) {
            throw new SavedVisitQuestionsReadError(
              ownUnreadable.every(hasUnsupportedSavedQuestionFields)
                ? 'unsupported_saved_question_format'
                : 'invalid_question',
            );
          }
          return parsed;
        },
      )
    : await records.list('visit_question');
  return rows.filter(
    row => (row as AppointmentQuestionRecord).appointmentId === appointmentId,
  ) as AppointmentQuestionRecord[];
}
