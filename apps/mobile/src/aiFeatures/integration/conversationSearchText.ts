import {
  isPhotoOrMealSource,
  requireNonPhotoSources,
} from '../../conversationTools/conversationArtifactSources';
import type { ConversationArtifact } from '../../storage/conversationArtifactCodec';
import { retainedResearchSearchText } from './retainedResearchSearch';

/** The text of a saved answer that a search can match. An answer that cites a
 * photo or a meal is found by its question and answer only. It must not throw:
 * one refused answer would end the search of all the others. */
export function conversationSearchText(
  saved: Pick<ConversationArtifact, 'question' | 'answer' | 'sources'>,
) {
  const research = saved.sources.some(isPhotoOrMealSource)
    ? ''
    : retainedResearchSearchText(requireNonPhotoSources(saved.sources));
  return `${saved.question} ${saved.answer} ${research}`
    .normalize('NFKC')
    .toLowerCase();
}
