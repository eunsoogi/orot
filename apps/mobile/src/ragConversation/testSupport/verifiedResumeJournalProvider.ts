import type { ExecutionConsentPort } from '@orot/agent-runtime';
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
  beforeFirstTerminal?: () => Promise<void>;
  /** The whole answer has arrived, but the stream is still open. */
  afterFirstTerminal?: () => Promise<void>;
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
  let followUp = false;
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: descriptor.id,
    displayName: descriptor.displayName,
    capabilities: {
      ...descriptor.capabilities,
      streaming: true,
      structuredOutputStreaming: true,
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
        await input.beforeFirstTerminal?.();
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
      if (first) await input.afterFirstTerminal?.();
    },
  };
  return {
    calls,
    provider,
    startFollowUp() {
      followUp = true;
    },
  };
}

export function revocableVerifiedJournalConsent(
  authorize: ExecutionConsentPort['authorize'],
) {
  let authorized = true;
  const invalidation = new Set<() => void>();
  const consent: ExecutionConsentPort = {
    async authorize(request) {
      return authorized ? authorize(request) : 'renewal_required';
    },
    isAuthorizationCurrent: () => authorized,
    subscribeAuthorizationInvalidation(_request, callback) {
      invalidation.add(callback);
      return () => {
        invalidation.delete(callback);
      };
    },
  };
  return {
    consent,
    listeners: () => invalidation.size,
    revoke() {
      authorized = false;
      invalidation.forEach(notify => notify());
    },
    restore() {
      authorized = true;
    },
  };
}
