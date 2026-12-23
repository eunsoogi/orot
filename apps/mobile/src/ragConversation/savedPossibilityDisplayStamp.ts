import { possibilityConversationOnlyField } from './conversationReportPresentation';
import type { ConversationArtifact } from '../storage/conversationArtifactCodec';
import type { DisplayMessage } from './conversationDisplayMessage';

/** Display metadata comes only from the committed artifact. A reply-only stamp
 * keeps a retried reply as prose; reports still require the owned saved-turn read. */
export function savedPossibilityDisplayStamp(
  artifact: Pick<
    ConversationArtifact,
    | 'createdAt'
    | 'possibilityOriginal'
    | 'possibilityOverviewOriginal'
    | 'possibilityConversationOnly'
  >,
): Pick<
  DisplayMessage,
  | 'committedPossibilityOriginal'
  | 'committedPossibilityCreatedAt'
  | 'committedOverviewPossibilityCreatedAt'
  | 'possibilityConversationOnly'
> {
  return artifact.possibilityOriginal
    ? {
        committedPossibilityOriginal: true,
        committedPossibilityCreatedAt: artifact.createdAt,
      }
    : artifact.possibilityOverviewOriginal
      ? { committedOverviewPossibilityCreatedAt: artifact.createdAt }
      : possibilityConversationOnlyField(artifact.possibilityConversationOnly);
}
