import type { SqlExecutor } from '@orot/storage';
import type { PossibilityPhotoSources } from '../diseaseHypotheses/possibilityPhotoSources';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { readConversationPhotoSubmissions } from './conversationStoredPhotoLinks';

/** Exact same-transaction archive proof, no file read, no persisted lease. */
export async function assertPossibilityPhotoAttestationCurrent(
  tx: SqlExecutor,
  attestation?: PossibilityPhotoSources,
) {
  if (!attestation) return;
  for (const photo of attestation.photos) {
    const groups = await readConversationPhotoSubmissions(tx, {
      timeZone: 'UTC',
      fromInclusive: photo.submittedAt,
      toExclusive: new Date(Date.parse(photo.submittedAt) + 1).toISOString(),
    });
    const found = groups.some(
      group =>
        group.submittedAt === photo.submittedAt &&
        group.direct?.reply === photo.replyId &&
        group.photoCount !== undefined &&
        group.photoCount >= photo.position,
    );
    if (!found)
      throw new RetainedSourceInvalidError(
        'A retained Conversation photo changed.',
      );
  }
}
