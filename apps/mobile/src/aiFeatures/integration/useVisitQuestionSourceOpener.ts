import { useCallback } from 'react';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import type { VisitQuestionsRenderInput } from './AiFeatureFlowScreen';

/** Opens a cited source, registering the ones that no answer registered yet. */
export function useVisitQuestionSourceOpener({
  onOpenSource,
  registerVisitQuestionSource,
  resolveSource,
}: Pick<
  VisitQuestionsRenderInput,
  'onOpenSource' | 'registerVisitQuestionSource' | 'resolveSource'
>) {
  return useCallback(
    (reference: EvidenceItem) =>
      onOpenSource(
        resolveSource(reference)
          ? reference
          : registerVisitQuestionSource(reference as VisitQuestionEvidenceItem),
      ),
    [onOpenSource, registerVisitQuestionSource, resolveSource],
  );
}
