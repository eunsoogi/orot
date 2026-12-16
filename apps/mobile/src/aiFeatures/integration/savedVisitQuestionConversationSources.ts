import { VisitQuestionConversationSourceSchema } from '@orot/domain';
import type { VisitQuestionConversationSource } from '@orot/domain';
import { conversationSourceItem } from '../../agent/visitQuestions/conversationEvidence';
import {
  readConversationEvidenceSource,
  visitConversationSources,
} from '../../agent/visitQuestions/conversationSources';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { SavedVisitQuestionsReadError } from './savedVisitQuestionCitation';

/**
 * Register the Conversation photos and meals cited by a saved question from
 * their saved labels alone. Showing the saved question reads no photo or
 * meal, so a later deletion leaves the citation visible. Reuse checks the
 * source again, and opening it shows the saved label with the current photo
 * description or meal, or a missing source once it was deleted or hidden.
 */
export function savedConversationCitations(
  sources: readonly VisitQuestionConversationSource[] | undefined,
  registry: LocalEvidenceReferenceRegistry,
) {
  return (sources ?? []).map(value => {
    const parsed = VisitQuestionConversationSourceSchema.safeParse(value);
    if (!parsed.success)
      throw new SavedVisitQuestionsReadError('invalid_question');
    const source = parsed.data;
    const { content, ...reference } = conversationSourceItem(source);
    return registry.add({
      reference,
      content,
      readSource: signal => readConversationEvidenceSource(source, signal),
      async validate(signal) {
        return (
          !signal.aborted && (await visitConversationSources.validate(source))
        );
      },
    });
  });
}
