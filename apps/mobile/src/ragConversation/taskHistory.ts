import type { EvidenceItem } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { materialValues } from '../aiFeatures/integration/materialValues';
import type { RagConversationMessage } from './task';

/** Guard JSON objects before reading model or historical-message fields. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A calendar title does not establish an observed appointment state. */
export function appointmentState(content: string): { eventState?: string } {
  if (!content.startsWith('appointment: ')) return {};
  try {
    const record: unknown = JSON.parse(
      materialValues(content).slice('appointment: '.length),
    );
    return isObject(record) && typeof record.status === 'string'
      ? { eventState: record.status }
      : {};
  } catch {
    // Unstructured content remains evidence without an inferred state.
    return {};
  }
}

/** Only literature, and records read next to it, state their revisions. */
export const citedRevisions = (
  item: EvidenceItem,
  items: readonly EvidenceItem[],
) =>
  item.sourceKind === 'external_medical' ||
  (item.sourceKind === 'personal_record' &&
    items.some(
      source =>
        source.sourceKind === 'external_medical' &&
        source.sourceId === 'europe-pmc',
    ))
    ? {
        sourceRevision: item.sourceRevision,
        evidenceRevision: item.evidenceRevision,
      }
    : {};

/** Preserve structurally valid prior conversation as context, never current evidence. */
export function priorMessages(
  context: JsonValue | undefined,
): readonly RagConversationMessage[] {
  // Current visit entry stores the same validated history inside its intent context.
  if (isObject(context)) context = context.history as JsonValue | undefined;
  if (!Array.isArray(context)) return [];
  return context.flatMap(message => {
    if (
      !message ||
      typeof message !== 'object' ||
      Array.isArray(message) ||
      (message.role !== 'user' && message.role !== 'assistant') ||
      typeof message.content !== 'string'
    )
      return [];
    return [{ role: message.role, content: message.content }];
  });
}
