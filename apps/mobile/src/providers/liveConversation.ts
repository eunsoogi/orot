import type {
  ConversationInvocation,
  LanguageModelProvider,
} from '@orot/model-runtime';

let releaseLast: (() => void) | undefined;

/** Tell the selected adapter which live conversation its requests belong to.
 * Only an adapter that can keep a conversation's context is wrapped; every
 * other provider keeps its own object. */
export function forLiveConversation(
  provider: LanguageModelProvider,
  session: { readonly id: string; readonly version: number } | undefined,
  aside?: true,
): LanguageModelProvider {
  const { releaseConversation } = provider;
  if (!session || !releaseConversation) return provider;
  releaseLast = releaseConversation;
  const conversation: ConversationInvocation = {
    id: `${session.id}:${session.version}`,
    ...(aside ? { aside } : {}),
  };
  return {
    ...provider,
    generate: (request, options) =>
      provider.generate(request, { ...options, conversation }),
    ...(provider.stream
      ? {
          stream: (request, options) =>
            provider.stream!(request, { ...options, conversation }),
        }
      : {}),
  };
}

/** The open conversation closed, changed or was deleted. */
export function releaseLiveConversation() {
  const release = releaseLast;
  releaseLast = undefined;
  release?.();
}
