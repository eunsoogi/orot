import { legacySummaryPeriodAvailable } from './legacySummaryPeriodQuarantine';
import type { ReadOnlyPeriodValidation } from './readOnlyPeriodValidation';
import {
  createManualHistoryRepository,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import type { SavedGeneratedSummarySource } from '../conversationTools/conversationArtifactSources';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { decodeSavedSymptomSummary } from './symptomSummaryStorageCodec';
import { assertRetainedEvidenceCurrent } from './retainedEvidenceFreshness';
import { validateDailyReportArtifact } from './dailyReportArtifactValidation';
import type { measureHistoryValidationCost } from '../providers/conversationHistoryDiagnostic';

/** A generated parent is usable only at its exact revision with every input still current. */
export async function assertConversationSummaryParent(
  tx: SqlExecutor,
  database: SqlDatabase,
  source: SavedGeneratedSummarySource,
  validatePeriod?: ReadOnlyPeriodValidation,
  measureCost?: typeof measureHistoryValidationCost,
) {
  if (
    (source.reference.locator as { type?: unknown }).type === 'daily_report'
  ) {
    const daily = await validateDailyReportArtifact(
      tx,
      source.id,
      createManualHistoryRepository(database),
      true,
    );
    if (!daily || daily.fingerprint !== source.revision)
      throw new RetainedSourceInvalidError(
        'The daily report changed or was removed.',
      );
    return;
  }
  // Fetch the body and reprove its exact invalidation fence in one SQLite step.
  // Later policy and source checks still run on every edge.
  const rows = await tx.execute(
    'SELECT r.result_json FROM symptom_summary_runs r WHERE r.id = ? AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries invalid WHERE invalid.id = r.id)',
    [source.id],
  );
  const raw = rows.rows[0]?.result_json;
  const summary = measureCost
    ? measureCost('artifact_parent_decode', () =>
        decodeSavedSymptomSummary(raw),
      )
    : decodeSavedSymptomSummary(raw);
  const expectedType =
    summary?.analysis.presentation === 'symptom_summary'
      ? 'symptom_summary'
      : 'disease_possibilities';
  if (
    !summary ||
    summary.inputLineage !== 'complete' ||
    (measureCost
      ? measureCost('artifact_parent_fingerprint', () => fingerprint(summary))
      : fingerprint(summary)) !== source.revision ||
    (source.reference.locator as { type?: unknown }).type !== expectedType
  )
    throw new RetainedSourceInvalidError(
      'The generated summary changed or was removed.',
    );
  if (!(await legacySummaryPeriodAvailable(tx, summary)))
    throw new RetainedSourceInvalidError(
      'The legacy summary must be regenerated.',
    );
  await assertRetainedEvidenceCurrent(
    tx,
    summary.sources,
    createManualHistoryRepository(database),
    false,
    undefined,
    validatePeriod,
  );
}
