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

// Reject control/binary bytes, raw JPEG headers, URI/file schemes, POSIX
// absolute paths, and contiguous base64 payloads (>= 64 chars) in persisted
// Visit conversation metadata.
const POSIX_ABSOLUTE_PATH =
  /(?:^|[\s"'(=])\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+/u;
const ENCODED_PAYLOAD = /[A-Za-z0-9+/_-]{64,}={0,2}/u;

function hasControlOrBinaryBytes(value: string): boolean {
  if (value.includes('\xff\xd8\xff')) return true;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x08 ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0xfffd
    )
      return true;
  }
  return false;
}

/** Bounded plain-text guard for persisted Visit meal labels and photo observations. */
export function isSafeVisitSourceText(value: unknown): value is string {
  return (
    isDirectPhotoReplyText(value) &&
    !hasControlOrBinaryBytes(value) &&
    !POSIX_ABSOLUTE_PATH.test(value) &&
    !ENCODED_PAYLOAD.test(value)
  );
}

/**
 * Validate a Visit Questions meal or sent-photo observation source inside a
 * persisted Conversation artifact. Non-Visit artifacts must never carry these
 * source kinds, and meal/photo metadata must remain bounded plain text with
 * no raw bytes, base64 payloads, or file paths.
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
      ref.sourceRevision === parsed.revision &&
      isSafeVisitSourceText(parsed.label)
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
      isSafeVisitSourceText(parsed.label) &&
      isSafeVisitSourceText(parsed.observation)
    );
  }
  return false;
}
