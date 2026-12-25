import type { SqlExecutor } from '@orot/storage';
import { deletePreparedVisitQuestions } from '../../storage/deletePreparedVisitQuestions';
import type { VisitQuestion } from '@orot/domain';
import { localEvidenceFingerprint } from './evidence';
import { VisitReviewOutdatedError } from './saveRefusal';
import type {
  SavedQuestionRevision,
  VisitQuestionCandidate,
} from './taskContract';

/** Reject stale lists and identity reuse before any destructive list replacement. */
export function validateQuestionIdentities(
  previous: readonly VisitQuestion[],
  appointmentId: string,
  snapshot: readonly SavedQuestionRevision[],
  questions: readonly VisitQuestionCandidate[],
): Map<string, VisitQuestion> {
  const all = new Map(previous.map(row => [row.id, row]));
  const current = previous.filter(row => row.appointmentId === appointmentId);
  const expected = new Map(snapshot.map(row => [row.id, row.revision]));
  if (
    expected.size !== snapshot.length ||
    current.length !== expected.size ||
    current.some(row => expected.get(row.id) !== localEvidenceFingerprint(row))
  )
    throw new VisitReviewOutdatedError(
      'The saved question list changed before saving.',
    );
  const seen = new Set<string>();
  for (const question of questions) {
    const identity = question.identity;
    // Domain parsing trims IDs; reject aliases before ownership checks and writes.
    if (
      !identity?.id ||
      identity.id !== identity.id.trim() ||
      seen.has(identity.id)
    )
      throw new Error('Each reviewed question needs a unique identity.');
    seen.add(identity.id);
    const existing = all.get(identity.id);
    if (existing) {
      if (
        existing.appointmentId !== appointmentId ||
        !identity.expectedRevision ||
        expected.get(identity.id) !== identity.expectedRevision
      )
        throw new VisitReviewOutdatedError(
          'The saved question identity or revision changed.',
        );
    } else if (identity.expectedRevision || expected.has(identity.id)) {
      throw new VisitReviewOutdatedError(
        'The saved question no longer exists.',
      );
    }
    if (question.legacySource && question.legacySource.id !== identity.id)
      throw new Error(
        'The legacy source does not match the question identity.',
      );
  }
  return all;
}

/** Whether the person changed the saved question. Its stored row decides, so an
 * edit that was undone counts as unchanged. */
export function editsSavedQuestion(
  row: VisitQuestion,
  question: VisitQuestionCandidate,
): boolean {
  return (
    row.questionText.trim() !== question.questionText.trim() ||
    row.rationale?.trim() !== question.rationale.trim() ||
    row.priority !== question.priority
  );
}

/** The validated review snapshot gives the exact prior membership of this appointment. */
export function deleteOmittedPreparedQuestions(
  transaction: SqlExecutor | undefined,
  {
    appointmentId,
    expectedSavedQuestions,
  }: {
    readonly appointmentId: string;
    readonly expectedSavedQuestions: readonly SavedQuestionRevision[];
  },
  reviewed: readonly Pick<VisitQuestion, 'id'>[],
) {
  const retained = new Set(reviewed.map(question => question.id));
  const removed = expectedSavedQuestions
    .map(question => question.id)
    .filter(id => !retained.has(id));
  return deletePreparedVisitQuestions(transaction, appointmentId, removed);
}
