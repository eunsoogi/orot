import { createManualHistoryRepository } from '@orot/storage';
import type { EvidenceReference } from '@orot/agent-runtime';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { createDailyReportSourceRouting } from '../dailyReportSources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { buildManualHistoryEvidence } from '../manualHistoryEvidence';
import { buildMemoryEvidence } from '../memoryEvidence';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import type { VisitSourceKind } from './lockedVisitSources';
import { openLockedSourceDatabase } from './openLockedSourceDatabase';

/** Starts the readers of the app over the file, as after a restart. */
export function startSourceReaders(file: string) {
  const { database, records, close, loadLocalData } =
    openLockedSourceDatabase(file);
  const registry = new LocalEvidenceReferenceRegistry();
  const { readSource } = createDailyReportSourceRouting({
    registry,
    data: loadLocalData,
    report: { lookup: jest.fn() },
  });
  return {
    registry,
    readSource,
    close,
    /** What the saved question of this visit cites. */
    async cited(kind: VisitSourceKind): Promise<EvidenceReference> {
      const data = await loadLocalData();
      const state = await loadSavedVisitQuestionState({
        appointmentId: `visit-${kind}`,
        records,
        sourceReader: data.repository,
        registry,
        readHealthContext: data.readHealthContext,
        data,
      });
      if (state.status !== 'ready') throw new Error(`Not ready: ${kind}`);
      const [question] = state.questions;
      return [
        ...question!.citations,
        ...(question!.generatedArtifactContext ?? []),
      ][0]!;
    },
    async memory() {
      const storage = new SqlCipherAgentMemoryStorage(database);
      const memories = await storage.listRecords();
      return (
        await buildMemoryEvidence({ records: memories, storage, registry })
      ).items[0]!;
    },
    async history() {
      const repository = createManualHistoryRepository(database);
      const candidates = await repository.listEvidence();
      return buildManualHistoryEvidence({ candidates, repository, registry })
        .items[0]!;
    },
  };
}
