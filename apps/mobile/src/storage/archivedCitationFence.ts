import type { SqlExecutor } from '@orot/storage';
import { isPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import { assertConversationSourcesNotRemoved } from './conversationArtifactDependencies';
import type { selectArchivedCitation } from './selectArchivedCitation';

/** A saved report outlives a deleted record, and its link opens the record as
 * it is now. So a removed one must reach that read, which reports it missing,
 * instead of failing the lookup. Every other link keeps the removal fence. */
export async function assertArchivedCitationOpens(
  tx: SqlExecutor,
  source: NonNullable<ReturnType<typeof selectArchivedCitation>>,
  inSummary: boolean,
) {
  const savedReport =
    inSummary ||
    ('savedReportDisplay' in source && source.savedReportDisplay === true);
  if (
    savedReport &&
    !isPeriodSummarySource(source) &&
    'records' in source &&
    source.records.length
  )
    return;
  await assertConversationSourcesNotRemoved(tx, { sources: [source] });
}
