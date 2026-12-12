import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { gate } from '../../aiFeatures/integration/testSupport/appleVisitOpeningFixture';
import type { ApiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderTypes';

export const partial = 'Unverified chunk A';
export const candidate = 'Final candidate B';

/** The send owner holds final validation separately from the model call clock. */
export function verifiedConversationStreamFixture(
  descriptor: ApiKeyProviderDescriptor,
  interrupt: boolean,
) {
  const opened = gate();
  const read = gate();
  const completed = gate();
  const validate = gate();
  const provider: LanguageModelProvider = {
    id: descriptor.id,
    kind: 'language-model',
    displayName: descriptor.displayName,
    capabilities: { ...descriptor.capabilities, streaming: true },
    async generate() {
      throw new Error('This fixture exercises only the model event stream');
    },
    async *stream(_request, options) {
      // The synthetic transport produces HTTP open before any model event.
      options?.onResponseStarted?.();
      opened.open();
      await read.wait;
      yield providerSuccess({ type: 'text_delta', text: partial } as const);
      await completed.wait;
      if (interrupt) {
        yield providerFailure({
          code: 'provider_unavailable',
          message: 'Synthetic disconnection',
          retryable: true,
        });
        return;
      }
      yield providerSuccess({
        type: 'completed',
        response: {
          text: candidate,
          toolCalls: [],
          finishReason: 'complete',
        },
      } as const);
    },
  };
  return { provider, opened, read, completed, validate };
}
