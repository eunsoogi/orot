import type { PossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import type { RagConversationOutcome } from '../../ragConversation/outcome';

const receipts = new WeakMap<RagConversationOutcome, PossibilityPhotoSources>();

/** Proof leaves the photo review only after accepted publication, never in model fields. */
export function rememberRoutedPossibilityPhotos(
  outcome: RagConversationOutcome,
  sources: PossibilityPhotoSources,
) {
  if (outcome.status === 'answer') receipts.set(outcome, sources);
  return outcome;
}

export function routedPossibilityPhotos(outcome: RagConversationOutcome) {
  return receipts.get(outcome);
}
