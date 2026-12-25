import {
  isConversationPhotoSource,
  requireNonPhotoSources,
} from '../../conversationTools/conversationArtifactSources';
import type { ConversationArtifact } from '../../storage/conversationArtifactCodec';
import { retainedResearchSearchText } from './retainedResearchSearch';

/** The text of a saved answer that a search can match. */
export function conversationSearchText(
  saved: Pick<ConversationArtifact, 'question' | 'answer' | 'sources'>,
) {
  const research = saved.sources.some(isConversationPhotoSource)
    ? ''
    : retainedResearchSearchText(requireNonPhotoSources(saved.sources));
  return `${saved.question} ${saved.answer} ${research}`
    .normalize('NFKC')
    .toLowerCase();
}
