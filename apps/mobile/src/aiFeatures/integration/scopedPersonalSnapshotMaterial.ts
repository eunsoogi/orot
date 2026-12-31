import { loadInitialPersonalEvidenceChunks } from '../../healthEvidence/localEvidenceData';
import type { EvidenceCandidateScope } from '../../healthEvidence/evidenceCandidateScope';
import type { PersonalCandidateMaterial } from '../../healthEvidence/scopedPersonalCandidateReceipt';
import { memorySensitiveIdentifiers } from './memoryEvidence';
import type { AiFeatureLocalData } from './localData';

/** Existing raw source reads before registration or model alias creation.
 * The exact same stock selector is rerun by a live scoped receipt. */
export async function readPersonalSnapshotMaterial(
  data: AiFeatureLocalData,
  signal: AbortSignal,
  query: string,
  scope: EvidenceCandidateScope | undefined,
  personalRecordsOnly: boolean,
  trackScoped: boolean,
): Promise<PersonalCandidateMaterial> {
  const selection = await data.readCandidates(query, signal, scope);
  const manualHistorySelection = await data.readManualHistoryCandidates(
    query,
    signal,
    scope,
  );
  const identities = selection.candidates.map(entry => ({
    kind: entry.kind,
    id: entry.record.id,
  }));
  const persistedChunks = await (personalRecordsOnly
    ? loadInitialPersonalEvidenceChunks(data, identities, signal)
    : data.loadCurrentChunks(identities, signal));
  // Linked extracted names need the same transcript-revision guard as selected clinical rows.
  const staleIdentities = [
    ...identities,
    ...selection.dependencies
      .filter(
        entry =>
          entry.kind === 'medication_assertion' &&
          entry.record.provenance.origin === 'derived',
      )
      .map(entry => ({ kind: entry.kind, id: entry.record.id })),
  ];
  const staleArtifacts = await data.loadStaleArtifacts(staleIdentities, signal);
  // Keep the original cross-store redaction scan. Only actual matching
  // identifiers, never unrelated memory text, are part of the raw receipt.
  const memoryRecords =
    scope?.selection === 'health_overview'
      ? []
      : await data.loadMemoryRecords();
  const records = [...selection.candidates, ...selection.dependencies];
  const personalText =
    JSON.stringify(records) + JSON.stringify(manualHistorySelection.candidates);
  const identifiers = await data.findIdentifiers(
    personalText +
      JSON.stringify(
        memoryRecords.map(record => ({ text: record.text, meta: record.meta })),
      ),
    signal,
  );
  const redactionIdentifiers = trackScoped
    ? [
        ...new Set(
          [...identifiers, ...memorySensitiveIdentifiers(memoryRecords)].filter(
            id => id && personalText.includes(id),
          ),
        ),
      ].sort()
    : [];
  return {
    memoryRecords,
    identifiers,
    redactionIdentifiers,
    selection,
    manualHistorySelection,
    persistedChunks,
    staleArtifacts,
    identities,
    staleIdentities,
  };
}
