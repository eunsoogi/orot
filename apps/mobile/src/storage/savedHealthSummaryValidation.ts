import type {
  ManualHistoryRepository,
  SqlDatabase,
  SqlExecutor,
} from '@orot/storage';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import type { SavedSymptomSummary } from '../diseaseHypotheses/savedSummaries';
import type { ConversationArtifact } from './conversationArtifactTypes';
import { assertConversationArtifactCurrent } from './conversationArtifactFreshness';
import { assertRetainedEvidenceCurrent } from './retainedEvidenceFreshness';
import { withWritePeriodCalculations } from './writePeriodCalculationScope';

/** The full check a Health Record Summary bookmark runs when it is saved. */
export async function savedHealthSummaryCurrent(
  tx: SqlExecutor,
  database: SqlDatabase,
  artifact: ConversationArtifact,
  original: Pick<SavedSymptomSummary, 'sources'>,
  history: ManualHistoryRepository,
) {
  try {
    await withWritePeriodCalculations(tx, async validate => {
      await assertConversationArtifactCurrent(
        tx,
        database,
        artifact,
        false,
        validate,
      );
      await assertRetainedEvidenceCurrent(
        tx,
        original.sources,
        history,
        false,
        undefined,
        validate,
      );
    });
    return true;
  } catch (error) {
    if (error instanceof RetainedSourceInvalidError) return false;
    throw error;
  }
}
