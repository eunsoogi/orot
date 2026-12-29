import { useCallback, useMemo, useState } from 'react';
import type { RefusedVisitQuestion } from '../agent/visitQuestions/saveRefusal';
import {
  editedReviewEntry,
  reviewProblems,
  type ReviewedQuestion,
} from './questionProblems';
import { isValidReview } from './questionReview';
import type { NextVisitEvidenceReference, NextVisitQuestion } from './types';

type Mark = Pick<
  ReviewedQuestion<NextVisitEvidenceReference>,
  'original' | 'refusal'
>;

/** What the review knows about each draft question beside its text: how it read
 * before the person edited it, and why the last save left it out. */
export function useQuestionMarks<T extends NextVisitEvidenceReference>(
  draftQuestions: readonly NextVisitQuestion<T>[],
) {
  const [marks, setMarks] = useState<Readonly<Record<string, Mark>>>({});
  const reviewed = useMemo(
    () =>
      draftQuestions.map((question): ReviewedQuestion<T> => ({
        ...{ question, selected: true },
        ...(question.identity ? marks[question.identity.id] : {}),
      })),
    [draftQuestions, marks],
  );
  const markEdited = useCallback(
    (before: NextVisitQuestion<T>, after: NextVisitQuestion<T>) => {
      const id = before.identity?.id;
      if (!id) return;
      setMarks(current => {
        const { original, refusal } = editedReviewEntry<T, ReviewedQuestion<T>>(
          { question: before, selected: true, ...current[id] },
          after,
        );
        return { ...current, [id]: { original, refusal } };
      });
    },
    [],
  );
  /** Every other question of that save was stored as it reads now. */
  const markRefused = useCallback(
    (refused: readonly RefusedVisitQuestion[]) =>
      setMarks(current =>
        Object.fromEntries(
          refused.map(({ id, reason }) => [
            id,
            { ...current[id], refusal: reason },
          ]),
        ),
      ),
    [],
  );
  const isEdited = useCallback(
    (id: string) => Boolean(marks[id]?.original),
    [marks],
  );
  const clearMarks = useCallback(() => setMarks({}), []);
  const { lines, blocked } = reviewProblems(reviewed);
  return {
    ...{ markEdited, markRefused, isEdited, clearMarks },
    isReviewValid: isValidReview(reviewed),
    questionProblems: lines,
    fixBeforeSave: blocked,
  };
}
