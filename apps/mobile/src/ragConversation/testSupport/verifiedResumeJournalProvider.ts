import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { ApiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderTypes';

export function verifiedResumeJournalProvider(input: {
  descriptor: ApiKeyProviderDescriptor;
  candidate: string;
  draft: string;
  evidenceId: string;
  failure?: 'invalid citation' | 'repairable envelope';
  rejectedCandidate: string;
}) {
  const {
    descriptor,
    candidate,
    draft,
    evidenceId,
    failure,
    rejectedCandidate,
  } = input;
  const calls: LanguageModelRequest[] = [];
  let terminalEmitted = false;
  let followUp = false;
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: descriptor.id,
    displayName: descriptor.displayName,
    capabilities: {
      ...descriptor.capabilities,
      streaming: true,
      structuredOutputStreaming: false,
    },
    async generate() {
      throw new Error('Expected streaming dispatch');
    },
    async *stream(request) {
      calls.push(request);
      const first = calls.length === 1;
      const malformed = first && failure === 'repairable envelope';
      if (first) {
        yield providerSuccess({ type: 'text_delta', text: draft } as const);
        terminalEmitted = true;
      }
      yield providerSuccess({
        type: 'completed',
        response: {
          text: JSON.stringify({
            type: 'result',
            value: {
              answerKind: 'grounded',
              answer: followUp
                ? '합성 측정 기록이에요.'
                : malformed
                  ? rejectedCandidate
                  : candidate,
            },
            citations: malformed
              ? evidenceId
              : [
                  !followUp && failure === 'invalid citation'
                    ? 'outside-the-source-set'
                    : evidenceId,
                ],
          }),
          finishReason: 'complete',
          toolCalls: [],
        },
      } as const);
    },
  };
  return {
    calls,
    provider,
    didEmitTerminal: () => terminalEmitted,
    startFollowUp() {
      followUp = true;
    },
  };
}
