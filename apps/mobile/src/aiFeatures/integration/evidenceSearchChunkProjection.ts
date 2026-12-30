import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import type { ReviewState } from '@orot/domain';
import type { ChunkRecordType, EvidenceChunk } from '@orot/rag';
import { fingerprint } from './evidenceUtils';

export type EvidenceSearchChunkOptions = [
  reviewState: ReviewState,
  recordType?: ChunkRecordType,
  persistedId?: string,
  persisted?: EvidenceChunk,
];

/** Builds the exact public and encrypted-local index projections from already redacted text.
 * The registry resolves the original and owns publication of the local chunk.
 */
export function projectEvidenceSearchChunk(
  item: EvidenceItem,
  original: EvidenceReference,
  safeText: string,
  [
    reviewState,
    recordType = 'evidence_span',
    persistedId,
    persisted,
  ]: EvidenceSearchChunkOptions,
) {
  // Hash stable local identity so fresh snapshots reuse vectors without exposing record IDs.
  const id =
    persistedId ??
    `local-chunk-${fingerprint({
      recordType,
      sourceKind: original.sourceKind,
      sourceId: original.sourceId,
      evidenceId: original.evidenceId,
    })}`;
  const chunk: EvidenceChunk = {
    id,
    text: safeText,
    metadata: {
      sourceId: item.sourceId,
      sourceRecordIds: [item.sourceId],
      evidenceId: item.evidenceId,
      evidenceLocator: {
        kind: 'text_range',
        startOffset: 0,
        endOffset: safeText.length,
      },
      effectiveTime: item.effectiveTime,
      recordType,
      reviewState,
    },
  };
  const locator = original.locator;
  const sourceIds =
    locator && typeof locator === 'object' && !Array.isArray(locator)
      ? (locator as { readonly sourceIds?: unknown }).sourceIds
      : undefined;
  const local = persisted ?? {
    ...chunk,
    metadata: {
      ...chunk.metadata,
      sourceId: original.sourceId,
      evidenceId: original.evidenceId,
      sourceRecordIds: Array.isArray(sourceIds)
        ? sourceIds.filter(
            (value): value is string => typeof value === 'string',
          )
        : [original.sourceId],
      evidenceLocator:
        original.sourceKind === 'reviewed_memory'
          ? chunk.metadata.evidenceLocator
          : { kind: 'structured_record', recordId: original.evidenceId },
    },
  };

  return { chunk, local };
}
