import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

/** Float only the reviewed live opening; terminal and restored rows belong to history. */
export function overviewProfileReply(
  pending:
    | Pick<
        NonNullable<ConversationSession['pendingMessage']>,
        'initialResponse' | 'withholdHealthBody'
      >
    | null
    | undefined,
  canPaint: boolean,
) {
  if (!canPaint || !pending || pending.withholdHealthBody) return undefined;
  const opening = pending.initialResponse;
  return opening?.source !== 'receipt' && opening?.text.trim()
    ? opening.text
    : undefined;
}
