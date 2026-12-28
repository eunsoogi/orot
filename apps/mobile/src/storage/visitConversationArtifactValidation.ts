import type { JsonValue } from '@orot/model-runtime';
import { parseConversationLocator } from '../agent/visitQuestions/conversationEvidence';
import { parseVisitPhotoCitationId } from '../aiFeatures/integration/visitConversationArtifactSource';
import { isDirectPhotoReplyText } from './conversationDirectPhotoReplies';

export type VisitConversationArtifactSourceKind =
  'visit_meal_record' | 'visit_conversation_photo';

export function isVisitConversationArtifactSourceKind(
  kind: unknown,
): kind is VisitConversationArtifactSourceKind {
  return kind === 'visit_meal_record' || kind === 'visit_conversation_photo';
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

/**
 * Validate a Visit Questions meal or sent-photo observation source inside a
 * persisted Conversation artifact. Non-Visit artifacts must never carry these
 * source kinds, and photo metadata must remain bounded text with no raw bytes
 * or file references.
 */
export function validVisitConversationArtifactSource(
  source: Record<string, unknown>,
  ref: Record<string, unknown>,
  artifact: Record<string, unknown>,
): boolean {
  if (
    artifact.visitQuestions === undefined ||
    ref.sourceKind !== 'personal_record'
  )
    return false;
  const parsed = parseConversationLocator(ref.locator as JsonValue);
  if (!parsed || !validTimestamp(parsed.occurredAt)) return false;
  if (source.kind === 'visit_meal_record') {
    const keys = Object.keys(source).sort().join(',');
    return (
      keys === 'id,kind,occurredAt,reference,revision' &&
      parsed.kind === 'meal_record' &&
      source.id === parsed.id &&
      source.revision === parsed.revision &&
      source.occurredAt === parsed.occurredAt &&
      ref.sourceId === `meal_record:${parsed.id}` &&
      ref.evidenceId === ref.sourceId &&
      ref.sourceRevision === parsed.revision
    );
  }
  if (source.kind === 'visit_conversation_photo') {
    const keys = Object.keys(source).sort().join(',');
    const slot = parseVisitPhotoCitationId(parsed.id);
    return (
      keys === 'kind,occurredAt,position,reference,replyId,revision' &&
      parsed.kind === 'conversation_photo' &&
      Boolean(slot) &&
      source.replyId === slot!.replyId &&
      source.position === slot!.position &&
      source.occurredAt === parsed.occurredAt &&
      source.revision === 'sent-jpeg-v1' &&
      parsed.revision === 'sent-jpeg-v1' &&
      ref.sourceId === `conversation_photo:${parsed.id}` &&
      ref.evidenceId === ref.sourceId &&
      ref.sourceRevision === 'sent-jpeg-v1' &&
      isDirectPhotoReplyText(parsed.label) &&
      isDirectPhotoReplyText(parsed.observation)
    );
  }
  return false;
}
