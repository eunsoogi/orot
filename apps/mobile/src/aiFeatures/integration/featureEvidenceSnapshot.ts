import { bindSelectedCurrentEvidenceChunks } from '../../healthEvidence/localEvidenceData';
import type { EvidenceCandidateScope } from '../../healthEvidence/evidenceCandidateScope';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { createLocalEvidenceSnapshot } from './evidenceSnapshot';
import type { LocalEvidenceSnapshot } from './evidenceSnapshot';
import type { AiFeatureLocalData } from './localData';
import type { PrivateEvidenceRag } from './privateEvidenceRag';
import type { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import { stableEvidenceReference } from './stableEvidenceReference';
import { fingerprint } from './evidenceUtils';
import { activeScopedHealthRun } from './scopedHealthRunRegistry';
import { readScopedPersonalEvidence } from '../../healthEvidence/scopedPersonalEvidenceRead';
import { readPersonalSnapshotMaterial } from './scopedPersonalSnapshotMaterial';

const indexedChunkFingerprints = new WeakMap<object, Map<string, string>>();

/** A memory tool reads only stored memory with its original trust state; unrelated clinical records are never selected or embedded. */
export async function loadFeatureMemorySnapshot(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
  ownedRun?: ScopedHealthRun,
): Promise<LocalEvidenceSnapshot> {
  if (signal.aborted)
    throw new Error('The local evidence request was cancelled.');
  const scopedRun = ownedRun ?? activeScopedHealthRun(registry);
  // Until the actual reviewed-memory reader positively proves its membership,
  // a real memory lookup cannot certify an erased journal prefix.
  scopedRun?.trackRead(undefined);
  const memoryRecords = await data.loadMemoryRecords();
  const identifiers = await data.findIdentifiers(
    JSON.stringify(
      memoryRecords.map(record => ({ text: record.text, meta: record.meta })),
    ),
    signal,
  );
  if (signal.aborted)
    throw new Error('The local evidence request was cancelled.');
  for (const identifier of identifiers)
    registry.registerSensitiveIdentifier(identifier);
  return createLocalEvidenceSnapshot({
    // The personal corpus was not searched, so this snapshot makes no inventory claim about it.
    inventory: {
      inventoryComplete: false,
      availableKinds: [],
      queriedKinds: [],
      unsupportedKinds: [],
      truncatedKinds: [],
    },
    records: [],
    manualHistoryCandidates: [],
    persistedChunks: [],
    loadCurrentPersistedChunks: async () => [],
    staleArtifacts: [],
    loadCurrentStaleArtifacts: async () => [],
    repository: data.repository,
    manualHistory: data.manualHistory,
    memoryRecords,
    memoryStorage: data.memoryStorage,
    registry,
  });
}

/** Loads a ranked window plus exact dependencies; catalog coverage is separate from payload size. */
export async function loadFeatureEvidenceSnapshot(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
  query = '',
  scope?: EvidenceCandidateScope,
  personalRecordsOnly = false,
  ownedRun?: ScopedHealthRun,
): Promise<LocalEvidenceSnapshot> {
  if (signal.aborted)
    throw new Error('The local evidence request was cancelled.');
  const run = ownedRun ?? activeScopedHealthRun(registry);
  const { material, scopeCurrent, nativeScope } =
    await readScopedPersonalEvidence({
      data,
      run,
      query,
      scope,
      signal,
      isCurrent: () => data.isCurrentDatabase?.() !== false,
      read: readSignal =>
        readPersonalSnapshotMaterial(
          data,
          readSignal,
          query,
          scope,
          personalRecordsOnly,
          !!run,
        ),
    });
  const {
    selection,
    manualHistorySelection,
    persistedChunks,
    staleArtifacts,
    identities,
    staleIdentities,
  } = material;
  const { memoryRecords, identifiers } = material;
  const records = [...selection.candidates, ...selection.dependencies];
  if (signal.aborted)
    throw new Error('The local evidence request was cancelled.');
  for (const identifier of identifiers)
    registry.registerSensitiveIdentifier(identifier);
  const snapshot = await createLocalEvidenceSnapshot({
    inventory: selection.catalog,
    records,
    candidateRecords: selection.candidates,
    unloadedSources: selection.unloadedSources,
    // Coverage includes truncation from either independently bounded source.
    hasMoreCandidates:
      selection.hasMoreCandidates || manualHistorySelection.hasMoreCandidates,
    documentNotes: selection.documentNotes,
    undatedHistoryLeftOut: manualHistorySelection.undatedMatch,
    calendarDates: scope?.localDays !== undefined,
    manualHistoryCandidates: manualHistorySelection.candidates,
    persistedChunks,
    loadCurrentPersistedChunks: () => data.loadCurrentChunks(identities),
    loadCurrentPersistedChunksFor: personalRecordsOnly
      ? bindSelectedCurrentEvidenceChunks(data, identities)
      : undefined,
    staleArtifacts,
    loadCurrentStaleArtifacts: () => data.loadStaleArtifacts(staleIdentities),
    repository: data.repository,
    manualHistory: data.manualHistory,
    memoryRecords,
    personalRecordsOnly,
    memoryStorage: data.memoryStorage,
    registry,
    scopeCurrent,
  });

  if (run && nativeScope) {
    for (const item of snapshot.items) {
      if (item.sourceKind === 'personal_record')
        run.coverAlias(stableEvidenceReference(item));
      else if (item.sourceKind === 'reviewed_memory')
        // A separate reviewed-memory selector must positively prove its
        // own complete scope; the raw personal read proves only redaction.
        run.trackRead(undefined);
    }
  }
  return snapshot;
}

/** Re-embeds only missing or changed local text while the encrypted RAG service remains open.
 * The index refuses the aliases of a turn, so only a private adapter is accepted. */
export async function indexChangedFeatureEvidence(
  rag: PrivateEvidenceRag,
  snapshot: Pick<LocalEvidenceSnapshot, 'chunks'>,
  signal: AbortSignal,
): Promise<void> {
  let fingerprints = indexedChunkFingerprints.get(rag);
  if (!fingerprints) {
    fingerprints = new Map();
    indexedChunkFingerprints.set(rag, fingerprints);
  }
  const changed = snapshot.chunks.filter(
    chunk => fingerprints?.get(chunk.id) !== fingerprint(chunk.text),
  );
  if (changed.length > 0) {
    await rag.index(changed, { signal });
    for (const chunk of changed) {
      fingerprints.set(chunk.id, fingerprint(chunk.text));
    }
  }
}
