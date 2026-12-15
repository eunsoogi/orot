// Synthetic data only: reads one saved synthetic checkup back through the
// real Visit Questions search path, with a pass-through ranker.
import { createRecordRepository, runMigrations } from '@orot/storage';
import type { EvidenceItem } from '@orot/agent-runtime';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createBoundedVisitQuestionChunkBuilder } from '../../agent/visitQuestions/boundedEvidenceChunks';
import { searchVisitQuestionEvidence } from '../../agent/visitQuestions/evidenceSearch';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from './syntheticCheckupDocument';

/** The Visit Questions evidence item for a synthetic checkup excerpt. */
export async function syntheticDocumentVisitEvidence(
  effectiveAt?: string,
): Promise<EvidenceItem> {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    await saveSyntheticDocument(
      database,
      syntheticCheckupDocument(),
      effectiveAt,
    );
    const result = await searchVisitQuestionEvidence({
      query: '콜레스테롤',
      maxEvidenceItems: 4,
      sourceKind: 'personal_record',
      repository: createRecordRepository(database),
      rag: passThroughRag,
      buildChunks: createBoundedVisitQuestionChunkBuilder(async () =>
        createLocalEvidenceData(database),
      ),
    });
    const [item] = result.batch.items;
    if (!item || result.batch.items.length !== 1)
      throw new Error('Expected one synthetic document excerpt.');
    return item;
  } finally {
    close();
  }
}
