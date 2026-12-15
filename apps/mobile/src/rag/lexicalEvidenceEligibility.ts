import {
  eligibleHybridChunks,
  type EvidenceChunk,
  type EvidenceRemovalReader,
} from '@orot/rag';

export type { EvidenceRemovalReader };

/** Apply the existing persisted deletion fence to a caller-owned candidate page. */
export function eligibleLexicalEvidence(
  chunks: readonly EvidenceChunk[],
  reader: EvidenceRemovalReader,
): Promise<EvidenceChunk[]> {
  return eligibleHybridChunks(chunks, reader);
}
