import { useCallback, useEffect, useState } from 'react';
import { pendingPresentationRead } from '../storage/pendingPresentationRead';
import { useIsFocused } from '@react-navigation/native';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServices';
import type { SavedVisitQuestionsLoadState } from '../aiFeatures/integration/savedVisitQuestions';

export interface OverviewPreparationLoaders {
  readonly loadSavedVisitQuestions?: AiFeatureServices['loadSavedVisitQuestions'];
}

/** Reads existing local summaries only; opening Overview never generates questions or writes health data. */
export function useOverviewPreparationData(
  appointmentId: string | undefined,
  { loadSavedVisitQuestions }: OverviewPreparationLoaders,
) {
  const focused = useIsFocused();
  const [attempt, setAttempt] = useState(0);
  const [questions, setQuestions] =
    useState<SavedVisitQuestionsLoadState | null>(null);
  const [questionState, setQuestionState] = useState<
    'loading' | 'ready' | 'failed'
  >('loading');
  const retry = useCallback(() => setAttempt(value => value + 1), []);

  useEffect(() => {
    if (!focused) return;
    setQuestions(null);
    setQuestionState(appointmentId ? 'loading' : 'ready');
    if (!appointmentId) return;
    const fail = () => setQuestionState('failed');
    if (!loadSavedVisitQuestions) return fail();
    return pendingPresentationRead(async signal => {
      const result = await loadSavedVisitQuestions(appointmentId);
      if (signal.aborted) return;
      if (result.appointmentId !== appointmentId || result.status === 'error')
        return fail();
      setQuestions(result);
      setQuestionState('ready');
    }, fail);
  }, [focused, appointmentId, loadSavedVisitQuestions, attempt]);

  return {
    questions,
    questionState,
    retry,
  };
}
