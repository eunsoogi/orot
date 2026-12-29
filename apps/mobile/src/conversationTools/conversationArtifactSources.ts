import type {
  SavedGeneratedConversationSource,
  SavedGeneratedSummarySource,
  SavedGeneratedResearchSource,
  SavedSummarySource,
} from '../diseaseHypotheses/savedSummaries';
import type { EvidenceReference } from '@orot/agent-runtime';
export type {
  SavedGeneratedConversationSource,
  SavedGeneratedSummarySource,
  SavedGeneratedResearchSource,
} from '../diseaseHypotheses/savedSummaries';

/** Generated parents remain distinct from clinical records and retain their exact revision. */
/** The protected request remains the authority for the original and recognized section. */
export type ConversationPhotoArtifactSource = {
  readonly kind: 'conversation_photo';
  readonly reference: EvidenceReference;
  readonly requestId: string;
  readonly sectionId: string;
};
/** Visit Questions citations to a recorded meal (full content revision) or a
 * sent Conversation photo observation (attachment identity only, never raw image bytes). */
export type VisitMealArtifactSource = {
  readonly kind: 'visit_meal_record';
  readonly reference: EvidenceReference;
  readonly id: string;
  readonly revision: string;
  readonly occurredAt: string;
};
export type VisitPhotoArtifactSource = {
  readonly kind: 'visit_conversation_photo';
  readonly reference: EvidenceReference;
  readonly replyId: string;
  readonly position: 1 | 2 | 3;
  readonly occurredAt: string;
  readonly revision: 'sent-jpeg-v1';
};
export type VisitConversationArtifactSource =
  VisitMealArtifactSource | VisitPhotoArtifactSource;
export type ConversationArtifactSource =
  | SavedSummarySource
  | ConversationPhotoArtifactSource
  | VisitConversationArtifactSource;

export function isConversationPhotoSource(
  source: ConversationArtifactSource,
): source is ConversationPhotoArtifactSource {
  return 'kind' in source && source.kind === 'conversation_photo';
}

export function isVisitConversationSource(
  source: ConversationArtifactSource,
): source is VisitConversationArtifactSource {
  return (
    'kind' in source &&
    (source.kind === 'visit_meal_record' ||
      source.kind === 'visit_conversation_photo')
  );
}

/** A photo or a recorded meal, which only its own reader may open. Its text
 * must not reach a search, a report input or another feature. */
export function isPhotoOrMealSource(
  source: ConversationArtifactSource,
): source is ConversationPhotoArtifactSource | VisitConversationArtifactSource {
  return isConversationPhotoSource(source) || isVisitConversationSource(source);
}

/** Consumers without photo or Visit conversation-evidence ownership must refuse the entire input. */
export function requireNonPhotoSources(
  sources: readonly ConversationArtifactSource[],
): readonly SavedSummarySource[] {
  if (sources.some(isPhotoOrMealSource))
    throw new Error('Conversation photo source is unsupported.');
  return sources.filter(
    (source): source is SavedSummarySource => !isPhotoOrMealSource(source),
  );
}

export function isGeneratedSummarySource(
  source: ConversationArtifactSource,
): source is SavedGeneratedSummarySource {
  return 'kind' in source && source.kind === 'generated_summary';
}

export function isOriginalConversationSource(
  source: ConversationArtifactSource,
): source is Exclude<
  ConversationArtifactSource,
  | SavedGeneratedSummarySource
  | SavedGeneratedConversationSource
  | SavedGeneratedResearchSource
  | ConversationPhotoArtifactSource
  | VisitConversationArtifactSource
> {
  return (
    !isGeneratedSummarySource(source) &&
    !isConversationPhotoSource(source) &&
    !isVisitConversationSource(source) &&
    !isGeneratedConversationSource(source) &&
    !isGeneratedResearchSource(source)
  );
}

export function isGeneratedResearchSource(
  source: ConversationArtifactSource,
): source is SavedGeneratedResearchSource {
  return 'kind' in source && source.kind === 'generated_research';
}

export function isGeneratedConversationSource(
  source: ConversationArtifactSource,
): source is SavedGeneratedConversationSource {
  return 'kind' in source && source.kind === 'generated_conversation';
}
