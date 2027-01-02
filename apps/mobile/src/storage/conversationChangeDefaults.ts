import { kindInRequest } from '../memory/conversationChangeRequest';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import { clarificationName } from '../memory/statementReference';
import { statedInRequest } from '../memory/statementMeaning';

/** What the person asks to do with a recording, a document or Apple Health data
 * gets its line also when the model proposed nothing for it. */
export function withAskedKind(
  question: string,
  proposed: readonly ProposedConversationChange[],
): readonly ProposedConversationChange[] {
  const fixed = proposed.length ? undefined : kindInRequest(question);
  if (fixed)
    return [{ item: 'record', action: 'forget', fixed, target: { words: '' } }];
  // A short reply can finish an earlier clarification even with no proposal.
  if (!proposed.length && clarificationName(question))
    return [{ item: 'memory', action: 'save' }];
  return proposed;
}

/** "기억해" is carried out also when the model proposed nothing for it. */
export function withAskedStatement(
  question: string,
  proposed: readonly ProposedConversationChange[],
): readonly ProposedConversationChange[] {
  const own = proposed.length ? undefined : statedInRequest(question);
  return own
    ? [{ item: 'memory', action: 'save', from: own, text: own }]
    : proposed;
}
