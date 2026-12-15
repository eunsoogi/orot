import { bindPossibilityPhotoDisplay } from './ownedPossibilityPhotoDisplay';
import type {
  SymptomSummaryStorage,
  SymptomSummaryHistory,
} from '../../diseaseHypotheses/savedSummaries';
import { hasCompleteSummaryLineage } from '../../diseaseHypotheses/savedSummaries';
import type {
  DiseaseHypothesisAnalysis,
  DiseaseHypothesisRunOutcome,
} from '../../diseaseHypotheses/types';
import type { SelectedAiResolution } from './provider';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  captureSymptomSummarySources,
  restoreSymptomSummary,
} from './symptomSummarySources';
import { withSavedSummaryDocumentNotices } from './restoreHealthSummary';
import { fingerprint } from './evidenceUtils';
import { assertConversationNotCancelled } from '../../storage/conversationArtifactCancellation';

const displayedStorageOwners = new WeakMap<
  SymptomSummaryStorage,
  () => boolean
>();

export async function openSummaryStorage() {
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await import('../../storage/secureDatabase');
  const { createSymptomSummaryStorage } =
    await import('../../storage/symptomSummaryStorage');
  const database = await openLocalAgentMemoryDatabase();
  const storage = createSymptomSummaryStorage(database);
  displayedStorageOwners.set(storage, () =>
    isCurrentLocalAgentMemoryDatabase(database),
  );
  return storage;
}

/** Saving never invokes a provider; a failed write leaves the generated result visible with an explicit warning. */
export function createSymptomSummaryPersistence(input: {
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly data: () => Promise<AiFeatureLocalData>;
  readonly storage?: () => Promise<SymptomSummaryStorage>;
}) {
  let opening: Promise<SymptomSummaryStorage> | undefined;
  let retry: (() => Promise<DiseaseHypothesisAnalysis | null>) | undefined;
  const store = () =>
    (opening ??= (input.storage ?? openSummaryStorage)().catch(error => {
      opening = undefined;
      throw error;
    }));
  async function readCommitted(id: string) {
    const storage = await store();
    const saved = await storage.read(id);
    if (!saved || !hasCompleteSummaryLineage(saved)) return null;
    const restored = await restoreSymptomSummary(
      saved,
      input.registry,
      await input.data(),
      false,
      'saved-source',
    );
    // Deletion or revision changes may commit while source links are rebuilt.
    const latest = await storage.readWithStatus(id);
    const revision = fingerprint(saved);
    if (
      !latest ||
      'status' in latest ||
      fingerprint(latest.summary) !== revision
    )
      return null;
    const analysis =
      latest.sourceChanged && restored.savedSummary?.status === 'saved'
        ? {
            ...restored,
            savedSummary: { ...restored.savedSummary, sourceChanged: true },
          }
        : restored;
    // The revision belongs to this exact rendered original, not to an earlier read of its ID.
    const displayed = withSavedSummaryDocumentNotices(
      analysis,
      latest.summary.medicalDocuments,
    );
    const owner = displayedStorageOwners.get(storage);
    return {
      analysis:
        owner && !latest.sourceChanged
          ? bindPossibilityPhotoDisplay(
              displayed,
              latest.summary,
              storage,
              owner,
            )
          : displayed,
      revision,
    };
  }
  async function readCommittedStatus(id: string) {
    const status = await (await store()).readWithStatus(id);
    if (!status || 'status' in status) return status;
    const result = await readCommitted(id);
    if (result) return result;
    // A deletion fence may change while sources are restored; never return the old text.
    const latest = await (await store()).readWithStatus(id);
    return latest && 'status' in latest ? latest : null;
  }
  const history: SymptomSummaryHistory = {
    retrySave: async () => retry?.() ?? null,
    list: async before => (await store()).list(before),
    async readStatus(id) {
      const result = await readCommittedStatus(id);
      return result && 'analysis' in result
        ? { analysis: result.analysis }
        : result;
    },
    async read(id) {
      return (await readCommitted(id))?.analysis ?? null;
    },
  };
  return {
    history,
    readCommittedStatus,
    async save(
      outcome: DiseaseHypothesisRunOutcome,
      selected: Extract<SelectedAiResolution, { status: 'ready' }>,
      runId: string,
      signal: AbortSignal,
      createdAt = new Date().toISOString(),
      documentContextSignal?: AbortSignal,
    ): Promise<DiseaseHypothesisRunOutcome> {
      if (outcome.status !== 'workflow' || outcome.result.status !== 'result')
        return outcome;
      let phase: 'source' | 'storage' = 'source';
      try {
        const admitted = outcome.result.checkpoint.evidenceReferences;
        if (!Array.isArray(admitted))
          throw new Error(
            'The generated result has no complete input lineage.',
          );
        const captured = await captureSymptomSummarySources(
          outcome.result.value,
          input.registry,
          signal,
          admitted,
        );
        // A source read failure and an attempted storage write need different recovery guidance.
        phase = 'storage';
        const id = `${createdAt}-${runId}`;
        const storage = await store();
        // A retired expanded run may have been waiting to acquire storage.
        assertConversationNotCancelled(documentContextSignal);
        const value = {
          id,
          createdAt,
          providerId: selected.provider.id,
          modelId: selected.modelId,
          modelName: selected.option.displayName,
          inputLineage: 'complete' as const,
          ...captured,
        };
        const contextualized = documentContextSignal
          ? await storage.withDocumentContext?.(value, documentContextSignal)
          : await storage.withDocumentContext?.(value);
        assertConversationNotCancelled(documentContextSignal);
        await storage.append(contextualized ?? value, signal);
        const analysis: DiseaseHypothesisAnalysis = {
          ...outcome.result.value,
          savedSummary: {
            status: 'saved',
            id,
            createdAt,
            modelName: selected.option.displayName,
          },
        };
        retry = undefined;
        const displayed =
          signal.aborted || documentContextSignal?.aborted
            ? analysis
            : withSavedSummaryDocumentNotices(
                analysis,
                contextualized?.medicalDocuments,
              );
        const owner = displayedStorageOwners.get(storage);
        if (owner && !signal.aborted && !documentContextSignal?.aborted)
          bindPossibilityPhotoDisplay(
            displayed,
            contextualized ?? value,
            storage,
            owner,
          );
        return {
          ...outcome,
          result: {
            ...outcome.result,
            value: displayed,
          },
        };
      } catch {
        retry = async () => {
          const result = await this.save(
            outcome,
            selected,
            runId,
            new AbortController().signal,
            createdAt,
          );
          return result.status === 'workflow' &&
            result.result.status === 'result'
            ? result.result.value
            : null;
        };
        return {
          ...outcome,
          result: {
            ...outcome.result,
            value: {
              ...outcome.result.value,
              savedSummary: {
                status: phase === 'source' ? 'source_unavailable' : 'failed',
              },
            },
          },
        };
      }
    },
  };
}
