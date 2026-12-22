import { parseDailyReportSections } from '../ragConversation/dailyReportSectionLayout';
import { parseConversationMessageDelivery } from '../ragConversation/conversationMessageDelivery';
import { parseConversationAttachedFile } from '../ragConversation/conversationAttachedFile';
import type { DisplayMessage } from '../ragConversation/conversationDisplayMessage';

export type ArchivedConversationPresentationMetadata = Pick<
  DisplayMessage,
  'delivery' | 'initialResponse' | 'answerCreatedAt' | 'attachedFile'
>;

/** Carry already persisted display metadata. No evidence, inference or backfill. */
export function archivedConversationPresentationMetadata(
  value: Record<string, unknown>,
): ArchivedConversationPresentationMetadata {
  const delivery = parseConversationMessageDelivery(value.delivery);
  const attachedFile = parseConversationAttachedFile(value.attachedFile);
  const at = value.answerCreatedAt;
  const answerCreatedAt =
    typeof at === 'string' &&
    Number.isFinite(Date.parse(at)) &&
    new Date(at).toISOString() === at
      ? at
      : undefined;
  const candidate = value.initialResponse;
  let initialResponse: DisplayMessage['initialResponse'];
  if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
    const { callId, text } = candidate as Record<string, unknown>;
    if (
      typeof callId === 'string' &&
      callId.length > 0 &&
      callId.length <= 200 &&
      typeof text === 'string' &&
      text.trim() &&
      Object.keys(candidate).every(key => key === 'callId' || key === 'text')
    )
      initialResponse = { callId, text };
  }
  return {
    ...(delivery && { delivery }),
    ...(answerCreatedAt && { answerCreatedAt }),
    ...(initialResponse && { initialResponse }),
    ...(attachedFile && { attachedFile }),
  };
}

/** A display projection carries only original observations, never a reconstructed
 * time, and the name of a file that is no longer there. */
export function conversationTimestampMetadata(value: {
  delivery?: DisplayMessage['delivery'];
  answerCreatedAt?: string;
  attachedFile?: DisplayMessage['attachedFile'];
}) {
  return {
    ...(value.delivery ? { delivery: value.delivery } : {}),
    ...(value.answerCreatedAt
      ? { answerCreatedAt: value.answerCreatedAt }
      : {}),
    ...(value.attachedFile ? { attachedFile: value.attachedFile } : {}),
  };
}

/** Invalid optional timestamps do not make the retained answer unreadable. */
export function sanitizeAnswerTimestamp(value: Record<string, unknown>) {
  const at = value.answerCreatedAt;
  if (
    typeof at !== 'string' ||
    !Number.isFinite(Date.parse(at)) ||
    new Date(at).toISOString() !== at
  )
    delete value.answerCreatedAt;
}

/** Preserve the artifact's existing turn key while projecting its display metadata. */
export function conversationArtifactTimestampMetadata(value: {
  createdAt: string;
  delivery?: DisplayMessage['delivery'];
  answerCreatedAt?: string;
  attachedFile?: DisplayMessage['attachedFile'];
}) {
  return {
    createdAt: value.createdAt,
    ...conversationTimestampMetadata(value),
  };
}
/** Invalid optional receipt data is omitted without rejecting retained content. */
export function sanitizeConversationDisplayMetadata(
  value: Record<string, unknown>,
) {
  sanitizeAnswerTimestamp(value);
  // A damaged saved Daily Summary layout is dropped, not the answer.
  if (
    value.dailyReportSections !== undefined &&
    (!value.dailyReport || !parseDailyReportSections(value.dailyReportSections))
  )
    delete value.dailyReportSections;
  const delivery = parseConversationMessageDelivery(value.delivery);
  delete value.delivery;
  if (delivery) value.delivery = delivery;
  const attachedFile = parseConversationAttachedFile(value.attachedFile);
  delete value.attachedFile;
  if (attachedFile) value.attachedFile = attachedFile;
}
