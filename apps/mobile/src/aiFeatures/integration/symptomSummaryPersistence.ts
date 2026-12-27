import { bindPossibilityPhotoDisplay } from './ownedPossibilityPhotoDisplay';
import type {
  SymptomSummaryStorage,
  SymptomSummaryHistory,
} from '../../diseaseHypotheses/savedSummaries';
import { hasCompleteSummaryLineage } from '../../diseaseHypotheses/savedSummaries';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { restoreSymptomSummary } from './symptomSummarySources';
import { withSavedSummaryDocumentNotices } from './restoreHealthSummary';
import { fingerprint } from './evidenceUtils';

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

/** Lists and reopens results that earlier versions saved. Nothing here writes a result or calls a provider. */
export function createSymptomSummaryPersistence(input: {
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly data: () => Promise<AiFeatureLocalData>;
  readonly storage?: () => Promise<SymptomSummaryStorage>;
}) {
  let opening: Promise<SymptomSummaryStorage> | undefined;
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
  };
}
