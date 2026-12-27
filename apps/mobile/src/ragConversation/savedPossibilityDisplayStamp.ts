import {
  isPossibilityReport,
  possibilityConversationOnlyField,
} from './conversationReportPresentation';
import type { ConversationArtifact } from '../storage/conversationArtifactCodec';
import type { DisplayMessage } from './conversationDisplayMessage';

/** Display metadata comes only from the committed artifact. A reply-only stamp
 * keeps a retried reply as prose; reports still require the owned saved-turn read.
 * A complete report without a receipt gets the display-only stamp, so that the
 * screen reads it at once. */
export function savedPossibilityDisplayStamp(
  artifact: Pick<
    ConversationArtifact,
    | 'createdAt'
    | 'status'
    | 'entryIntent'
    | 'submittedInput'
    | 'dailyReport'
    | 'healthSummary'
    | 'visitQuestions'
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
    : artifact.possibilityOverviewOriginal || isPossibilityReport(artifact)
      ? { committedOverviewPossibilityCreatedAt: artifact.createdAt }
      : possibilityConversationOnlyField(artifact.possibilityConversationOnly);
}
