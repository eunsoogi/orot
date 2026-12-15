import { useCallback, useEffect, useRef, useState } from 'react';
import { copyQuestions, isValidReview } from './questionReview';
import { useQuestionDraftControls } from './questionDraftControls';
import { useQuestionPersistence } from './useQuestionPersistence';
import { useCommittedContextKeys } from './useCommittedContextKeys';
import { useQuestionGeneration } from './useQuestionGeneration';
import type {
  NextVisitQuestionsController,
  NextVisitQuestionsControllerInputs,
} from './controllerTypes';
import type {
  EvidenceCaveat,
  NextVisitEvidenceReference,
  NextVisitQuestion,
  QuestionGenerationPhase,
  SavedQuestionsSnapshot,
} from './types';
export type { QuestionGenerationPhase } from './types';

/** Owns view transitions and rejects replies after visit/provider changes or newer user intent. */
export function useNextVisitQuestionsController<
  TReference extends NextVisitEvidenceReference,
>(
  inputs: NextVisitQuestionsControllerInputs<TReference>,
): NextVisitQuestionsController<TReference> {
  const {
    appointment,
    provider,
    savedQuestions,
    onGenerate,
    onSaveReviewedQuestions,
  } = inputs;
  const savedBaseline = useRef<
    readonly { id: string; revision: string }[] | null
  >(null);
  const [phase, setPhase] = useState<QuestionGenerationPhase>('idle');
  const [draftQuestions, setDraftQuestions] = useState<
    readonly NextVisitQuestion<TReference>[]
  >([]);
  const [savedOverride, setSavedOverride] =
    useState<SavedQuestionsSnapshot<TReference> | null>(null);
  const [caveats, setCaveats] = useState<readonly EvidenceCaveat[]>([]);
  // App-written photo and meal lines travel with the caveats they sit beside.
  const [localNotices, setLocalNotices] = useState<readonly string[]>([]);
  // Generated candidates are unpersisted; saved-list reviews stay clean until an actual edit.
  const [hasUnpersistedReview, setHasUnpersistedReview] = useState(false);
  const [sourceReference, setSourceReference] = useState<TReference | null>(
    null,
  );
  const appointmentKey =
    appointment.status === 'ready'
      ? // A rescheduled or edited appointment invalidates work even when its stable ID is unchanged.
        JSON.stringify(appointment.appointment)
      : appointment.status;
  const providerKey =
    provider.status === 'available' || provider.status === 'unavailable'
      ? JSON.stringify([
          provider.status,
          provider.selection.providerId,
          provider.selection.modelId,
        ])
      : provider.status;
  const currentContextKeys = useCommittedContextKeys(
    appointmentKey,
    providerKey,
  );
  const {
    save,
    saveMessage,
    clearMessage: clearSaveMessage,
    invalidate: invalidateSave,
  } = useQuestionPersistence({
    appointment,
    appointmentKey,
    contextKeys: currentContextKeys,
    draftQuestions,
    caveats,
    localNotices,
    savedBaseline,
    onSaveReviewedQuestions,
    setPhase,
    setDraftQuestions,
    setSavedOverride,
  });
  const {
    activity: generationActivity,
    preview: generationPreview,
    message: generationMessage,
    reset: resetGeneration,
    generate: runGeneration,
    cancelGeneration,
  } = useQuestionGeneration({
    appointment,
    appointmentKey,
    provider,
    providerKey,
    currentContextKeys,
    onGenerate,
    setPhase,
    setDraftQuestions,
    setHasUnpersistedReview,
    setCaveats,
    setLocalNotices,
    clearSaveMessage,
  });

  useEffect(() => {
    setPhase('idle');
    setDraftQuestions([]);
    setSavedOverride(null);
    setCaveats([]);
    setLocalNotices([]);
    setHasUnpersistedReview(false);
    resetGeneration();
    clearSaveMessage();
    setSourceReference(null);
  }, [appointmentKey, clearSaveMessage, resetGeneration]);

  const generate = useCallback(() => {
    const snapshot =
      savedOverride?.appointmentId ===
      (appointment.status === 'ready' ? appointment.appointment.id : null)
        ? savedOverride
        : savedQuestions.status === 'ready' &&
            appointment.status === 'ready' &&
            savedQuestions.appointmentId === appointment.appointment.id
          ? savedQuestions
          : null;
    savedBaseline.current =
      snapshot &&
      snapshot.questions.every(question => question.identity?.expectedRevision)
        ? snapshot.questions.map(question => ({
            id: question.identity!.id,
            revision: question.identity!.expectedRevision!,
          }))
        : null;
    return runGeneration();
  }, [appointment, savedOverride, savedQuestions, runGeneration]);

  const startReview = useCallback(
    (
      questions: readonly NextVisitQuestion<TReference>[],
      reviewCaveats: readonly EvidenceCaveat[] = [],
      reviewNotices: readonly string[] = [],
    ) => {
      // Opening a saved list supersedes pending generation and save replies.
      resetGeneration();
      invalidateSave();
      savedBaseline.current = questions.every(
        question => question.identity?.expectedRevision,
      )
        ? questions.map(question => ({
            id: question.identity!.id,
            revision: question.identity!.expectedRevision!,
          }))
        : null;
      setDraftQuestions(copyQuestions(questions));
      setHasUnpersistedReview(false);
      setCaveats([...reviewCaveats]);
      setLocalNotices([...reviewNotices]);
      setPhase('reviewing');
      clearSaveMessage();
    },
    [clearSaveMessage, invalidateSave, resetGeneration],
  );

  const cancelReview = useCallback(() => {
    invalidateSave();
    setDraftQuestions([]);
    setHasUnpersistedReview(false);
    setCaveats([]);
    setLocalNotices([]);
    setPhase('idle');
    clearSaveMessage();
  }, [clearSaveMessage, invalidateSave]);

  const markDraftEdited = useCallback(() => setHasUnpersistedReview(true), []);
  const { updateQuestion, moveQuestion, removeQuestion } =
    useQuestionDraftControls<TReference>(
      draftQuestions,
      setDraftQuestions,
      markDraftEdited,
    );

  const isReviewValid = isValidReview(draftQuestions);

  return {
    phase,
    draftQuestions,
    savedOverride,
    caveats,
    localNotices,
    generationMessage,
    generationActivity,
    generationPreview,
    saveMessage,
    sourceReference,
    isReviewValid,
    hasUnsavedChanges:
      (phase === 'reviewing' || phase === 'saving') && hasUnpersistedReview,
    generate,
    cancelGeneration,
    startReview,
    cancelReview,
    updateQuestion,
    moveQuestion,
    removeQuestion,
    save,
    openSource: setSourceReference,
    closeSource: () => setSourceReference(null),
  };
}
