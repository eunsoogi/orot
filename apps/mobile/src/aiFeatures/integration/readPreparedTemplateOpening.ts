import type { generateContextualInitialReply } from '@orot/agent-runtime';
import type { ConversationTemplateOwner } from '../../ragConversation/conversationTemplateOwner';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { SelectedAiResolution } from './provider';

type Prepared = NonNullable<
  Parameters<typeof generateContextualInitialReply>[0]['preparedOpening']
>;

export function readPreparedTemplateOpening(
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  observer: RagConversationObserver,
  allowStructured: boolean,
): { source: Prepared; owner: ConversationTemplateOwner } | false | undefined {
  const prepared = observer.preparedTemplateOpening;
  if (!prepared) return;
  const { owner, opening, request } = prepared;
  if (
    owner !== observer.templateProposalOwner ||
    owner.providerId !== selected.provider.id ||
    owner.modelId !== selected.modelId ||
    prepared.recipient !== selected.recipient ||
    prepared.remoteProcessing !== selected.remoteProcessing
  )
    return false;
  const structured = allowStructured && Boolean(observer.onReviewedOpening);
  return {
    owner,
    source: {
      request,
      intent: 'ordinary',
      format: structured ? 'structured' : 'plain',
      isCurrent: signal => owner.recheck(signal),
      read: async () =>
        opening && (structured ? JSON.stringify(opening) : opening.text),
    },
  };
}
