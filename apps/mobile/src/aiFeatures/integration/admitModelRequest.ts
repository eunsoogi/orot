import type { LanguageModelProvider } from '@orot/model-runtime';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { selectionChanged } from './warmConversationProviderGuard';

/** Asks the conversation right before each request to the model. It may still
 * refuse the first one, and from then on it knows that a request has left. */
export function admitModelRequest(
  provider: LanguageModelProvider,
  admit: RagConversationObserver['beforeModelRequest'],
): LanguageModelProvider {
  if (!admit) return provider;
  const { stream, searchPublicWeb } = provider;
  return {
    ...provider,
    async generate(request, options) {
      return admit() ? provider.generate(request, options) : selectionChanged();
    },
    ...(stream && {
      async *stream(...args: Parameters<typeof stream>) {
        if (admit()) yield* provider.stream!(...args);
        else yield selectionChanged();
      },
    }),
    ...(searchPublicWeb && {
      async searchPublicWeb(...args: Parameters<typeof searchPublicWeb>) {
        return admit()
          ? provider.searchPublicWeb!(...args)
          : selectionChanged();
      },
    }),
  };
}

export const admitSelectedModel = <
  Selected extends { readonly provider: LanguageModelProvider },
>(
  selected: Selected,
  admit: RagConversationObserver['beforeModelRequest'],
): Selected => ({
  ...selected,
  provider: admitModelRequest(selected.provider, admit),
});
