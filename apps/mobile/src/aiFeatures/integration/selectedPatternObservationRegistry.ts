import type { EvidenceReference } from '@orot/agent-runtime';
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
import {
  indexPersonalRecord,
  personalEvidenceSource,
} from './personalEvidenceSource';
import { workInTurns } from '../../healthEvidence/workInTurns';
import type { Selection } from './selectedHealthPatternTypes';
import { registerLivePersonalLocation } from './verifiedBoundToolRead';

type Observed = Extract<
  LocalHealthEvidenceRecord,
  { kind: 'health_observation' }
>;

/** The exact record behind each measured point. */
export const measuredRecords = (
  points: readonly Readonly<{ record: Observed['record'] }>[],
): Observed[] =>
  points.map(({ record }) => ({ kind: 'health_observation', record }));

/** Issue stock local evidence aliases from already selected exact observations.
 * The current-chunk projection accepts only those original IDs on reproof. */
export async function buildSelectedPatternRegistry(
  database: SqlDatabase,
  records: readonly Observed[],
  { signal, isCurrent }: Selection,
) {
  const current = () => !signal.aborted && isCurrent();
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
  const sources = {
    records,
    loadCurrentPersistedChunks: () =>
      readCurrentEvidenceChunks(
        database,
        records.map(({ kind, record }) => ({ kind, id: record.id })),
        signal,
        true,
      ),
    loadCurrentPersistedChunksFor: readSelectedProof,
    loadCurrentStaleArtifacts: async () => [],
    repository: createLocalHealthEvidenceRepository(database),
  };
  const recordsById = new Map<string, LocalHealthEvidenceRecord[]>();
  const references = new Map<string, EvidenceReference>();
  // Every record is indexed first, because one can name another as its source.
  // Only citations are issued. The model gets one receipt from a registry of
  // its own, so nothing reads redacted text or a search chunk of a record.
  const built =
    (await workInTurns(records, current, entry =>
      indexPersonalRecord(recordsById, registry, entry),
    )) &&
    (await workInTurns(records, current, entry => {
      const { kind, record } = entry;
      const { source } = personalEvidenceSource(
        sources,
        recordsById,
        entry,
        chunkStructuredRecord(kind, record),
      );
      const reference = registry.addReference(source);
      registerLivePersonalLocation(registry, reference);
      references.set(record.id, reference);
    }));
  return built && references.size === records.length
    ? { registry, references, current }
    : undefined;
}

export type SelectedPatternEvidence = NonNullable<
  Awaited<ReturnType<typeof buildSelectedPatternRegistry>>
>;
