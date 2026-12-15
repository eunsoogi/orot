import { usePreparedQuestionRemovalConfirmation } from './usePreparedQuestionRemovalConfirmation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { nextVisitQuestionsCopy as copy } from './copy';
import { copyQuestions, isValidReview } from './questionReview';
import type { CommittedContextKeys } from './useCommittedContextKeys';
import type {
  AppointmentViewState,
  EvidenceCaveat,
  NextVisitEvidenceReference,
  NextVisitQuestion,
  NextVisitQuestionsScreenProps,
  QuestionGenerationPhase,
  SavedQuestionsSnapshot,
} from './types';

interface QuestionPersistenceInputs<
  TReference extends NextVisitEvidenceReference,
> {
  readonly appointment: AppointmentViewState;
  readonly appointmentKey: string;
  readonly contextKeys: MutableRefObject<CommittedContextKeys>;
  readonly draftQuestions: readonly NextVisitQuestion<TReference>[];
  readonly caveats: readonly EvidenceCaveat[];
  /** App-written photo and meal lines shown with this review. */
  readonly localNotices: readonly string[];
  readonly savedBaseline: MutableRefObject<
    readonly { readonly id: string; readonly revision: string }[] | null
  >;
  readonly onSaveReviewedQuestions: NextVisitQuestionsScreenProps<TReference>['onSaveReviewedQuestions'];
  readonly setPhase: Dispatch<SetStateAction<QuestionGenerationPhase>>;
  readonly setDraftQuestions: Dispatch<
    SetStateAction<readonly NextVisitQuestion<TReference>[]>
  >;
  readonly setSavedOverride: Dispatch<
    SetStateAction<SavedQuestionsSnapshot<TReference> | null>
  >;
}

/** Applies a save reply only while the visit and review operation still own the screen. */
export function useQuestionPersistence<
  TReference extends NextVisitEvidenceReference,
>(inputs: QuestionPersistenceInputs<TReference>) {
  const {
    appointment,
    appointmentKey,
    contextKeys,
    draftQuestions,
    caveats,
    localNotices,
    savedBaseline,
    onSaveReviewedQuestions,
    setPhase,
    setDraftQuestions,
    setSavedOverride,
  } = inputs;
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const operationId = useRef(0);
  const confirmRemoval = usePreparedQuestionRemovalConfirmation(draftQuestions);
  const invalidate = useCallback(() => {
    operationId.current += 1;
  }, []);
  const clearMessage = useCallback(() => setSaveMessage(null), []);

  useEffect(() => {
    return invalidate;
  }, [appointmentKey, invalidate]);

  const save = useCallback(async () => {
    if (
      appointment.status !== 'ready' ||
      !isValidReview(draftQuestions) ||
      !savedBaseline.current
    ) {
      setSaveMessage(copy.review.empty);
      return;
    }
    const saveAppointmentKey = appointmentKey;
    const saveVisitRevision = contextKeys.current.appointmentRevision;
    const baseline = savedBaseline.current;
    const beforeConfirmation = operationId.current;
    if (
      !(await confirmRemoval(baseline, draftQuestions)) ||
      operationId.current !== beforeConfirmation ||
      contextKeys.current.appointment !== saveAppointmentKey ||
      contextKeys.current.appointmentRevision !== saveVisitRevision ||
      savedBaseline.current !== baseline
    )
      return;
    const saveOperationId = ++operationId.current;
    const isCurrentSave = () =>
      operationId.current === saveOperationId &&
      contextKeys.current.appointment === saveAppointmentKey &&
      contextKeys.current.appointmentRevision === saveVisitRevision;

    setPhase('saving');
    setSaveMessage(null);
    try {
      const args = [
        appointment.appointment,
        copyQuestions(draftQuestions),
        [...caveats],
        baseline,
      ] as const;
      const questionIds = draftQuestions.flatMap(question =>
        question.identity &&
        !baseline.some(row => row.id === question.identity!.id)
          ? [question.identity.id]
          : [],
      );
      // Editing persisted questions cannot recertify their old caveats as a new generation.
      const result = questionIds.length
        ? await onSaveReviewedQuestions(...args, {
            questionIds,
            caveats: [...caveats],
            ...(localNotices.length ? { localNotices: [...localNotices] } : {}),
          })
        : await onSaveReviewedQuestions(...args);
      if (!isCurrentSave()) return;
      setSavedOverride({
        // Context keys include visit edits; persisted/displayed ownership still uses the stable ID.
        appointmentId: appointment.appointment.id,
        questions: copyQuestions(result.questions),
        caveats: [...result.caveats],
        localNotices: [...(result.localNotices ?? localNotices)],
      });
      setDraftQuestions([]);
      setPhase('saved');
      setSaveMessage(
        result.memoryStatus === 'retry_required'
          ? copy.review.memoryRetry
          : copy.review.saved,
      );
    } catch {
      if (!isCurrentSave()) return;
      setPhase('reviewing');
      setSaveMessage(copy.review.saveError);
    }
  }, [
    appointment,
    appointmentKey,
    caveats,
    localNotices,
    savedBaseline,
    contextKeys,
    confirmRemoval,
    draftQuestions,
    onSaveReviewedQuestions,
    setDraftQuestions,
    setPhase,
    setSavedOverride,
  ]);

  return { save, saveMessage, clearMessage, invalidate };
}
