import type { SqlExecutor } from '@orot/storage';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { readFilteredToolPeriod } from './conversationToolFilteredPeriod';
import type { ToolLineage } from './conversationToolLineage';
import { assertSummaryPeriodCurrent } from './symptomSummaryPeriods';

/** Whether a period that a saved call read itself has other contents now. A
 * record added to the period leaves the call stored, so a reader must treat it
 * as gone. Otherwise one outdated call would refuse every other call that is
 * read with it. A parent that changed is not such a period. */
export async function hasOutdatedToolPeriod(
  tx: SqlExecutor,
  sources: ToolLineage,
) {
  try {
    for (const source of sources) {
      if (!('kind' in source)) continue;
      if (source.kind === 'health_context_period')
        await assertSummaryPeriodCurrent(tx, source, false);
      else if (source.kind === 'filtered_medication_period')
        await readFilteredToolPeriod(tx, source, false);
    }
    return false;
  } catch (error) {
    if (error instanceof RetainedSourceInvalidError) return true;
    throw error;
  }
}
