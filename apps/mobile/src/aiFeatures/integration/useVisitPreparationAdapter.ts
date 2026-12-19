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
        ? (question, _history, signal, observer, context) => {
            const active = signal ?? new AbortController().signal;
            return run({
              question,
              context,
              signal: active,
              observer,
              resolveSelectedAi: () =>
                resolveSelectedAi(undefined, {
                  kind: 'report',
                  signal: active,
                }),
              confirmConsent,
              consent,
            });
          }
        : undefined,
    [run, resolveSelectedAi, confirmConsent, consent],
  );
}
