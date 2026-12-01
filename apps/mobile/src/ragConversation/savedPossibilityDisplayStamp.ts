import type { ConversationArtifact } from '../storage/conversationArtifactCodec';
import type { DisplayMessage } from './conversationDisplayMessage';

/** Publish only a committed artifact's typed display stamp. Overview must still
 * re-read the exact saved turn under its own native protection and provenance. */
export function savedPossibilityDisplayStamp(
  artifact: Pick<
    ConversationArtifact,
    'createdAt' | 'possibilityOriginal' | 'possibilityOverviewOriginal'
  >,
): Pick<
  DisplayMessage,
  | 'committedPossibilityOriginal'
  | 'committedPossibilityCreatedAt'
  | 'committedOverviewPossibilityCreatedAt'
> {
  return artifact.possibilityOriginal
    ? {
        committedPossibilityOriginal: true,
        committedPossibilityCreatedAt: artifact.createdAt,
      }
    : artifact.possibilityOverviewOriginal
      ? { committedOverviewPossibilityCreatedAt: artifact.createdAt }
      : {};
}
