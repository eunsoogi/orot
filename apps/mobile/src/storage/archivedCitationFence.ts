import type { SqlExecutor } from '@orot/storage';
import { openedAsUsed } from '../aiFeatures/integration/openedAsUsed';
import { assertConversationSourcesNotRemoved } from './conversationArtifactDependencies';
import type { selectArchivedCitation } from './selectArchivedCitation';

/** A saved report outlives a deleted record, and its link opens the record as
 * it is now. So a removed one must reach that read, which reports it missing,
 * instead of failing the lookup. The same holds for a record that an answer
 * opens by its identity. Every other link keeps the removal fence. */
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
    !('kind' in source && source.kind === 'health_context_period') &&
    'records' in source &&
    source.records.length
  )
    return;
  if (openedAsUsed(source)) return;
  await assertConversationSourcesNotRemoved(tx, { sources: [source] });
}
