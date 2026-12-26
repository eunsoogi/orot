import type { SourceRecord } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import type { MedicalDocumentFileDeletion } from './medicalDocumentFileDeletionBridge';

/** The app's own database, memory and search index, loaded when a deletion runs. */
export async function openStockRepository() {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  return openLocalStorage();
}

export async function removeStockSource(
  id: string,
  expectedRepository?: RecordRepository,
  verifySource?: (source: SourceRecord) => void,
) {
  const [
    { openLocalAgentMemoryDatabase },
    { createLocalE5RagService },
    { openOrReuseLocalAgentMemory },
    { removeLocalSourceWithMemory },
  ] = await Promise.all([
    import('../storage/secureDatabase'),
    import('../rag/localE5RagService'),
    import('../memory/localAgentMemory'),
    import('../memory/removeSourceWithMemory'),
  ]);
  const rag = createLocalE5RagService(await openLocalAgentMemoryDatabase());
  const memory = await openOrReuseLocalAgentMemory(rag.provider);
  return removeLocalSourceWithMemory(
    id,
    memory,
    undefined,
    expectedRepository,
    verifySource,
  );
}

/** Hide an original with `stage`. A stopped deletion can have left it hidden:
 * show it first, so that the hash check and the receipt cover it as well. */
export async function stageOriginal(
  files: Pick<MedicalDocumentFileDeletion, 'restore'>,
  id: string,
  stage: () => Promise<string>,
) {
  try {
    return await stage();
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'CLEANUP_FAILED')
      throw error;
    await files.restore(id);
    return stage();
  }
}
