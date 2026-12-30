import type {
  ConversationInvocation,
  LanguageModelProvider,
} from '@orot/model-runtime';

let releaseLast: (() => void) | undefined;

/** The saved session that a live turn belongs to; absent outside a live turn. */
export interface LiveTurn {
  readonly session?: { readonly id: string; readonly version: number };
  readonly unusedReplyFields?: ConversationInvocation['unusedReplyFields'];
}

/** Tell the selected adapter which live conversation its requests belong to.
 * Only an adapter that can keep a conversation's context is wrapped; every
 * other provider keeps its own object. */
export function forLiveConversation(
  provider: LanguageModelProvider,
  session: LiveTurn['session'],
  about: Omit<ConversationInvocation, 'id'> = {},
): LanguageModelProvider {
  const { releaseConversation } = provider;
  if (!session || !releaseConversation) return provider;
  releaseLast = releaseConversation;
  const conversation: ConversationInvocation = {
    id: `${session.id}:${session.version}`,
    ...about,
  };
  return {
    ...provider,
    continuesConversation: () =>
      provider.continuesConversation?.(conversation.id) === true,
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

/** The same execution, with its requests marked as this live turn's. */
export const inLiveTurn = <
  Execution extends { readonly provider: LanguageModelProvider },
>(
  execution: Execution,
  { session, unusedReplyFields }: LiveTurn,
): Execution => ({
  ...execution,
  provider: forLiveConversation(
    execution.provider,
    session,
    unusedReplyFields && { unusedReplyFields },
  ),
});

/** The open conversation closed, changed or was deleted. The owner stays known: a
 * turn that is still running can keep context again after this release. */
export function releaseLiveConversation() {
  releaseLast?.();
}
