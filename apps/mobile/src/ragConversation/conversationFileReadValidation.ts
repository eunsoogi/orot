import { DEFAULT_MULTI_AGENT_BUDGET } from '@orot/agent-runtime';
import type { SelectedApiDocument } from '../providers/apiKey/apiKeyProviderTypes';
import type { ConversationFileReceipt } from './conversationFileNativeModule';
import type { ConversationFileSections } from './conversationFileTurnTypes';

/** Why one native read gave no file. */
export type ConversationFileReadFailure = {
  readonly status:
    'busy' | 'cancelled' | 'unavailable' | 'unreadable' | 'size_exceeded';
};

/** One verified read. `original` is present only when it was asked for. */
export type ConversationFileRead =
  | ConversationFileReadFailure
  | Readonly<{
      status: 'available';
      contentHash: string;
      sections: ConversationFileSections;
      original?: SelectedApiDocument;
    }>;

// The selected-file-only bridge mirrors the common bounded evidence contract used by its native reader.
const localFileLimit = DEFAULT_MULTI_AGENT_BUDGET;
export const asRecord = (value: unknown) =>
  typeof value === 'object' && value && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Receipt identity and content hash that every native read must repeat. */
export function matchesReceipt(
  raw: Record<string, unknown>,
  receipt: ConversationFileReceipt,
): raw is Record<string, unknown> & { contentHash: string } {
  return (
    raw.receiptId === receipt.id &&
    raw.mediaType === receipt.mediaType &&
    raw.byteCount === receipt.byteCount &&
    typeof raw.contentHash === 'string' &&
    /^sha256:[0-9a-f]{64}$/u.test(raw.contentHash)
  );
}

/** Complete, ordered text within the page and UTF-8 limits, or why it is not. */
export function readSections(
  value: unknown,
  { mediaType }: ConversationFileReceipt,
): ConversationFileSections | 'unavailable' | 'size_exceeded' {
  const pdf = mediaType === 'application/pdf';
  if (!Array.isArray(value) || !value.length || (!pdf && value.length !== 1))
    return 'unavailable';
  if (value.length > localFileLimit.maxEvidenceItems) return 'size_exceeded';
  let remaining = localFileLimit.maxPayloadBytes;
  const sections: ConversationFileSections[number][] = [];
  for (const item of value) {
    const { text, pageNumber } = asRecord(item) ?? {};
    if (
      typeof text !== 'string' ||
      Object.keys(item).length !== (pdf ? 2 : 1) ||
      (pdf ? pageNumber !== sections.length + 1 : pageNumber !== undefined)
    )
      return 'unavailable';
    if (text.length > remaining) return 'size_exceeded';
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > remaining) return 'size_exceeded';
    if (!text.trim()) return 'unavailable';
    remaining -= bytes;
    sections.push(
      Object.freeze(pdf ? { text, pageNumber: sections.length + 1 } : { text }),
    );
  }
  return Object.freeze(sections);
}
