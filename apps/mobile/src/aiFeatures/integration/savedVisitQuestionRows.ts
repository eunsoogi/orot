import type { AppointmentQuestionRecord } from './savedVisitQuestionValidation';
import type { ReadableRecordRepository } from '../../storage/readableRecordList';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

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
          if (
            unreadable.some(
              raw =>
                (raw as { appointmentId?: unknown } | null)?.appointmentId ===
                appointmentId,
            )
          )
            throw new SavedVisitQuestionsReadError('invalid_question');
          return parsed;
        },
      )
    : await records.list('visit_question');
  return rows.filter(
    row => (row as AppointmentQuestionRecord).appointmentId === appointmentId,
  ) as AppointmentQuestionRecord[];
}
