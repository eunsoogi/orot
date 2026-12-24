import type { generateContextualInitialReply } from '@orot/agent-runtime';
import type { ConversationTemplateOwner } from '../../ragConversation/conversationTemplateOwner';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { SelectedAiResolution } from './provider';
import {
  recordingSelectionRecipient,
  sameRecordingRecipient,
} from './recordingSelectionRecipient';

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
    !sameRecordingRecipient(
      {
        providerId: owner.providerId,
        modelId: owner.modelId,
        recipient: prepared.recipient,
        remoteProcessing: prepared.remoteProcessing,
      },
      recordingSelectionRecipient(selected),
    )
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
