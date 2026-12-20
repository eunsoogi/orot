import type { SqlDatabase } from '@orot/storage';
import { captureIndependentReadRevision } from '../../storage/protectedReadRevision';
import { chunkStructuredRecord, type EvidenceChunk } from '@orot/rag';
import {
  readCurrentEvidenceChunks,
  readCurrentPatternObservationProofs,
} from '../../healthEvidence/currentEvidenceChunks';
import type { ReadValidationChunks } from './evidenceValidationContext';
import { bindPatternObservationRowProof } from './currentPersonalEvidenceRecord';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { buildPersonalEvidence } from './personalEvidence';

type Observed = Extract<
  LocalHealthEvidenceRecord,
  { kind: 'health_observation' }
>;

/** Issue stock local evidence aliases from already selected exact observations.
 * The current-chunk projection accepts only those original IDs on reproof. */
export function buildSelectedPatternRegistry(
  database: SqlDatabase,
  records: readonly Observed[],
  signal: AbortSignal,
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const recordsByBatch = new WeakMap<
    readonly EvidenceChunk[],
    {
      readonly records: ReadonlyMap<string, Observed['record']>;
      readonly current: () => boolean;
    }
  >();
  const readSelectedProof: ReadValidationChunks = async (
    ids,
    requestSignal,
  ) => {
    const revision = captureIndependentReadRevision(database);
    if (!revision)
      return readCurrentEvidenceChunks(database, ids, requestSignal, true);
    const proof = await readCurrentPatternObservationProofs(
      database,
      ids,
      requestSignal,
    );
    recordsByBatch.set(proof.chunks, {
      records: proof.records,
      current: revision.current,
    });
    return proof.chunks;
  };
  bindPatternObservationRowProof(readSelectedProof, (chunks, id) => {
    const proof = recordsByBatch.get(chunks);
    return proof && { record: proof.records.get(id), current: proof.current };
  });
  const evidence = buildPersonalEvidence({
    records,
    persistedChunks: records.map(({ kind, record }) =>
      chunkStructuredRecord(kind, record),
    ),
    loadCurrentPersistedChunks: () =>
      readCurrentEvidenceChunks(
        database,
        records.map(({ kind, record }) => ({ kind, id: record.id })),
        signal,
        true,
      ),
    loadCurrentPersistedChunksFor: readSelectedProof,
    staleArtifacts: [],
    loadCurrentStaleArtifacts: async () => [],
    repository: createLocalHealthEvidenceRepository(database),
    registry,
  });
  const references = new Map(
    evidence.items.flatMap(item => {
      const id = evidence.recordsByEvidenceId.get(item.evidenceId)?.record.id;
      return id === undefined ? [] : [[id, item] as const];
    }),
  );
  return references.size === records.length &&
    references.size === evidence.items.length
    ? { registry, references }
    : undefined;
}
