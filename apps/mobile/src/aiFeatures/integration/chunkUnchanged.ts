import type { EvidenceChunk } from '@orot/rag';
import type { EvidenceRecordIdentity } from '../../healthEvidence/currentEvidenceChunks';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import { stableJson } from './evidenceUtils';

export interface CurrentChunkReaders {
  readonly loadCurrentPersistedChunks: () => Promise<readonly EvidenceChunk[]>;
  /** Reads only the named records of the same snapshot. */
  readonly loadCurrentPersistedChunksFor?: (
    identities: readonly EvidenceRecordIdentity[],
    signal: AbortSignal,
  ) => Promise<readonly EvidenceChunk[]>;
}

/** Compares the content and metadata, including the transcript revision, of
 * the chunk that an opened citation came from. */
export async function chunkUnchanged(
  input: CurrentChunkReaders,
  { kind, record }: LocalHealthEvidenceRecord,
  prior: EvidenceChunk,
  signal: AbortSignal,
) {
  const chunks = await (input.loadCurrentPersistedChunksFor?.(
    [{ kind, id: record.id }],
    signal,
  ) ?? input.loadCurrentPersistedChunks());
  const current = chunks.find(chunk => chunk.id === prior.id);
  return !!current && stableJson(current) === stableJson(prior);
}
