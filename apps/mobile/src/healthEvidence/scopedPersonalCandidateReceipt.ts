import type { ScopedMutationScalar } from './healthContext/scopedMutationSql';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { SqlExecutor, SqlValue } from '@orot/storage';
import { rankedObservationPageLimit } from './evidenceCandidates';
import {
  candidateScopeCondition,
  evidenceQueryTerms,
} from './evidenceCandidateScope';
import type { EvidenceChunk } from '@orot/rag';
import type { EvidenceRecordIdentity } from './currentEvidenceChunks';
import type { LocalEvidenceCandidates } from './evidenceCandidates';
import type { ManualHistoryCandidateSelection } from './manualHistoryCandidates';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import {
  HEALTH_EVIDENCE_RECORD_KINDS,
  type LocalHealthEvidenceRecord,
} from './localEvidenceQueries';
import { HEALTH_OVERVIEW_KINDS } from './healthOverviewScope';
import {
  createScopedEvidenceReceipt,
  type ScopedEvidenceMutationWitness,
} from './healthContext/scopedEvidenceProof';
import {
  fingerprint,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';

export type PersonalCandidateMaterial = {
  selection: LocalEvidenceCandidates;
  manualHistorySelection: ManualHistoryCandidateSelection;
  persistedChunks: readonly EvidenceChunk[];
  staleArtifacts: readonly EvidenceRecordIdentity[];
  identities: readonly EvidenceRecordIdentity[];
  staleIdentities: readonly EvidenceRecordIdentity[];
  memoryRecords: readonly PersistedMemoryRecord[];
  identifiers: readonly string[];
  redactionIdentifiers: readonly string[];
};

export function rankedPersonalKinds(scope?: EvidenceCandidateScope) {
  return HEALTH_EVIDENCE_RECORD_KINDS.filter(
    kind =>
      kind !== 'source_record' &&
      (scope?.selection !== 'health_overview' ||
        HEALTH_OVERVIEW_KINDS.has(kind)) &&
      (scope?.selection !== 'medical_documents' || kind === 'evidence_span'),
  );
}

const members = (entries: readonly LocalHealthEvidenceRecord[]) =>
  entries.map(({ kind, record }) => ({
    kind,
    id: record.id,
    revision: fingerprint(record),
    projection: [stableJson(record)],
  }));

/** Same actual ranked page, exact dependency rows and local source chunks.
 * The global catalog count is not provider evidence; only its projected
 * completeness and actual coverage notes participate in this proof. */
export function personalCandidateReceipt(
  owner: object,
  epoch: number,
  query: string,
  scope: EvidenceCandidateScope | undefined,
  material: PersonalCandidateMaterial,
  witness?: ScopedEvidenceMutationWitness,
) {
  const { selection, manualHistorySelection, persistedChunks, staleArtifacts } =
    material;
  const ordered = (entries: readonly LocalHealthEvidenceRecord[]) =>
    entries.map(entry => [entry.kind, entry.record.id]);
  return createScopedEvidenceReceipt({
    owner,
    epoch,
    selector: ['stock-personal-candidates', query, stableJson(scope ?? null)],
    expectedGroups: [
      { key: 'ranked', kinds: rankedPersonalKinds(scope) },
      { key: 'dependencies', kinds: HEALTH_EVIDENCE_RECORD_KINDS },
    ],
    groups: [
      { key: 'ranked', complete: true, members: members(selection.candidates) },
      {
        key: 'dependencies',
        complete: true,
        members: members(selection.dependencies),
      },
    ],
    facts: [
      ordered(selection.candidates),
      ordered(selection.dependencies),
      stableJson(manualHistorySelection.candidates),
      stableJson(persistedChunks),
      stableJson(staleArtifacts),
      [...(selection.unloadedSources?.present ?? [])].sort(),
      [...material.redactionIdentifiers],
    ],
    coverage: [
      selection.catalog.inventoryComplete,
      [...selection.catalog.truncatedKinds],
      selection.hasMoreCandidates,
      [...(selection.documentNotes ?? [])],
      manualHistorySelection.hasMoreCandidates,
      manualHistorySelection.undatedMatch === true,
    ],
    mutationWitness: witness,
  });
}
export function positiveObservationScore(terms: readonly string[]) {
  return terms.map(() => 'instr(lower(r.payload_json), ?) > 0').join(' OR ');
}
export async function prunesZeroScore(
  tx: SqlExecutor,
  query: string,
  scope?: EvidenceCandidateScope,
) {
  const terms = evidenceQueryTerms(query);
  if (!terms.length || scope?.selection === 'health_overview') return false;
  const selected = candidateScopeCondition('health_observation', scope);
  const { rows } = await tx.execute(
    `SELECT 1 FROM health_observations r WHERE ${selected.sql} AND (${positiveObservationScore(terms)}) LIMIT 1 OFFSET ?`,
    [...selected.parameters, ...terms, rankedObservationPageLimit],
  );
  return rows.length === 1;
}
export function personalScopeScalars(
  parameters: readonly SqlValue[],
): ScopedMutationScalar[] {
  return parameters.map(value => {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    )
      return value;
    throw new Error('Unsupported stock personal scope parameter.');
  });
}
