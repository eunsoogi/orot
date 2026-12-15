import type { RagConversationObserver } from '../../ragConversation/conversationObserver';

export function bindPreparedTemplateOpening(
  observer: RagConversationObserver | undefined,
  request: string,
  proposal:
    | Readonly<{
        intent?: string;
        combinedOpening?: boolean;
        unreviewedOpening?: NonNullable<
          RagConversationObserver['preparedTemplateOpening']
        >['opening'];
      }>
    | undefined,
): RagConversationObserver | undefined {
  const owner = observer?.templateProposalOwner;
  if (
    !observer ||
    !owner ||
    !owner.current() ||
    observer.suppressContextualOpening ||
    !proposal?.combinedOpening ||
    (proposal.intent !== 'ordinary' && proposal.intent !== undefined)
  )
    return observer;
  return {
    ...observer,
    preparedTemplateOpening: {
      request,
      owner,
      opening: proposal.unreviewedOpening,
    },
  };
}
