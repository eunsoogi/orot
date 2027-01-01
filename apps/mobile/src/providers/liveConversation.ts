import type {
  ConversationInvocation,
  LanguageModelProvider,
} from '@orot/model-runtime';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';

let releases = 0;
let releaseLast: (() => void) | undefined;

/** Take this when a turn begins. It stays true until the open conversation is
 * released, after which nothing of that turn may keep model context again. */
export function liveContextWitness(): () => boolean {
  const began = releases;
  return () => releases === began;
}

/** The saved session that a live turn belongs to; absent outside a live turn. */
export interface LiveTurn {
  readonly session?: { readonly id: string; readonly version: number };
  readonly unusedReplyFields?: ConversationInvocation['unusedReplyFields'];
  /** The witness from the start of the turn. */
  readonly current?: () => boolean;
}

/** Tell the selected adapter which live conversation its requests belong to.
 * Only an adapter that can keep a conversation's context is wrapped; every
 * other provider keeps its own object. */
export function forLiveConversation(
  provider: LanguageModelProvider,
  session: LiveTurn['session'],
  about: Omit<ConversationInvocation, 'id' | 'isCurrent'> = {},
  current = liveContextWitness(),
): LanguageModelProvider {
  const { releaseConversation } = provider;
  if (!session || !releaseConversation) return provider;
  releaseLast = releaseConversation;
  const conversation: ConversationInvocation = {
    id: `${session.id}:${session.version}`,
    ...about,
    isCurrent: current,
  };
  return {
    ...provider,
    continuesConversation: () =>
      current() && provider.continuesConversation?.(conversation.id) === true,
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
  { session, unusedReplyFields, current }: LiveTurn,
): Execution => ({
  ...execution,
  provider: forLiveConversation(
    execution.provider,
    session,
    unusedReplyFields && { unusedReplyFields },
    current,
  ),
});

/** The open conversation closed, changed, was stopped or was deleted. A turn that
 * is still running finishes without kept context. */
export function releaseLiveConversation() {
  releases += 1;
  releaseLast?.();
}

subscribeLocalDataClear(releaseLiveConversation);
