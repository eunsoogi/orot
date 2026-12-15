import type { SqlDatabase } from '@orot/storage';
import { chunkStructuredRecord } from '@orot/rag';
import { readCurrentEvidenceChunks } from '../../healthEvidence/currentEvidenceChunks';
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
    loadCurrentPersistedChunksFor: (ids, current) =>
      readCurrentEvidenceChunks(database, ids, current, true),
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
