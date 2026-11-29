import { useMemo } from 'react';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { AiFeatureFlowScreenProps } from './AiFeatureFlowScreenTypes';

type Input = Pick<
  AiFeatureFlowScreenProps,
  'services' | 'resolveSelectedAi' | 'confirmConsent' | 'consent'
>;

/** Explicit actions and typed Conversation use the same provider and consent checks. */
export function useVisitPreparationAdapter(
  services: Input['services'],
  resolveSelectedAi: Input['resolveSelectedAi'],
  confirmConsent: Input['confirmConsent'],
  consent: Input['consent'],
): ConversationScreenProps['prepareVisitQuestions'] {
  const run = services.prepareVisitQuestionTurn;
  return useMemo(
    () =>
      run
        ? (question, _history, signal, observer, context) =>
            run({
              question,
              context,
              signal: signal ?? new AbortController().signal,
              observer,
              resolveSelectedAi,
              confirmConsent,
              consent,
            })
        : undefined,
    [run, resolveSelectedAi, confirmConsent, consent],
  );
}
