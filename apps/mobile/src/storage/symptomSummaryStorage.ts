import { notifyRecentReportSaved } from './agentMemoryVisibilityEvents';
import { setupSummaryRetentionSchema } from './summaryRetentionSchema';
import {
  readSummarySchemaCookie,
  summaryRetentionPreparation,
} from './summaryRetentionPreparation';
import { readSavedSummaryStatus } from './savedSummaryReadStatus';
import {
  markCurrentSummaryPeriodPolicy,
  visibleLegacySummaryPeriod,
} from './legacySummaryPeriodQuarantine';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import type { SymptomSummaryStorage } from '../diseaseHypotheses/savedSummaries';
import { decodeSavedSymptomSummary } from './symptomSummaryStorageCodec';
import { withMedicalDocumentContext } from '../generatedReports/medicalDocumentReportContext';
import {
  hasCompleteSummaryLineage,
  isPeriodSummarySource,
} from '../diseaseHypotheses/savedSummaries';
import { visibleSummary } from './symptomSummaryQuarantine';
import { appendSummaryPeriod } from './symptomSummaryPeriods';
import { assertRetainedEvidenceCurrent } from './retainedEvidenceFreshness';
import {
  isGeneratedConversationSource,
  isGeneratedSummarySource,
  isGeneratedResearchSource,
} from '../conversationTools/conversationArtifactSources';

function assertSummaryNotCancelled(signal?: AbortSignal) {
  if (signal?.aborted) {
    const error = new Error('The summary save was cancelled.');
    error.name = 'AbortError';
    throw error;
  }
}

/** Append-only generated results live in the existing SQLCipher database, never plaintext preferences. */
export function createSymptomSummaryStorage(
  database: SqlDatabase,
): SymptomSummaryStorage & { prepareRetentionGuards(): Promise<void> } {
  const manualHistory = createManualHistoryRepository(database);
  const ensure = summaryRetentionPreparation(database, setup);
  async function setup(captureCookie: boolean) {
    let cookie: Awaited<ReturnType<typeof readSummarySchemaCookie>>;
    // Atomic period revalidation may sort private values even when the reader adapter was not opened first.
    await database.execute('PRAGMA temp_store = MEMORY');
    await database.transaction(async tx => {
      await setupSummaryRetentionSchema(tx);
      if (captureCookie) cookie = await readSummarySchemaCookie(tx);
    });
    return cookie;
  }
  return {
    // Dependent writes need schema and lifecycle guards, not a browse page.
    prepareRetentionGuards: ensure,
    // Document names and notices are fixed once, before the summary's identity
    // and revision exist; append stores exactly the value it is given.
    withDocumentContext: (value, signal) =>
      withMedicalDocumentContext(
        database,
        value,
        value.sources.find(isPeriodSummarySource)?.scope.window,
        { signal, listUnreadWhenPartial: true },
      ),
    async append(value, signal) {
      assertSummaryNotCancelled(signal);
      await ensure();
      const serialized = JSON.stringify(value);
      if (!decodeSavedSymptomSummary(serialized))
        throw new Error('The summary cannot be saved.');
      assertSummaryNotCancelled(signal);
      let inserted = false;
      await database.transaction(async tx => {
        assertSummaryNotCancelled(signal);
        const invalid = await tx.execute(
          'SELECT id FROM conversation_invalid_summaries WHERE id = ? LIMIT 1',
          [value.id],
        );
        if (invalid.rows.length)
          throw new Error('The summary was removed or its sources changed.');
        const quarantine = await tx.execute(
          'SELECT status FROM summary_period_policy WHERE summary_id = ?',
          [value.id],
        );
        if (quarantine.rows[0]?.status === 'quarantined')
          throw new Error('The summary must be regenerated.');
        // Recheck even an idempotent retry; a quarantined result must not report a successful save.
        await assertRetainedEvidenceCurrent(tx, value.sources, manualHistory);
        const existing = await tx.execute(
          'SELECT result_json FROM symptom_summary_runs WHERE id = ?',
          [value.id],
        );
        if (existing.rows.length) {
          if (existing.rows[0]?.result_json !== serialized)
            throw new Error('A different result already owns this summary ID.');
          assertSummaryNotCancelled(signal);
          return;
        }
        await tx.execute(
          'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
          [value.id, value.createdAt, value.modelName, serialized],
        );
        await markCurrentSummaryPeriodPolicy(tx, value);
        for (const source of value.sources) {
          if (isPeriodSummarySource(source)) {
            await appendSummaryPeriod(tx, value.id, source);
            continue;
          }
          if (
            isGeneratedSummarySource(source) ||
            isGeneratedConversationSource(source) ||
            isGeneratedResearchSource(source)
          ) {
            await tx.execute(
              'INSERT OR IGNORE INTO symptom_summary_sources (summary_id, record_kind, record_id) VALUES (?, ?, ?)',
              [value.id, source.kind, source.id],
            );
            continue;
          }
          for (const record of source.records) {
            await tx.execute(
              'INSERT OR IGNORE INTO symptom_summary_sources (summary_id, record_kind, record_id) VALUES (?, ?, ?)',
              [value.id, record.kind, record.id],
            );
          }
        }
        // A pre-commit cancellation rolls back both the result and its source dependencies.
        assertSummaryNotCancelled(signal);
        inserted = true;
      });
      // Publish only a durable insert. Replaying the same ID is a no-op.
      if (inserted && value.analysis.presentation === 'symptom_summary')
        notifyRecentReportSaved();
    },
    async list(before) {
      await ensure();
      const rows = await database.execute(
        `SELECT r.id, r.created_at, r.model_name, CASE WHEN ${visibleLegacySummaryPeriod} THEN r.result_json ELSE NULL END AS result_json, NOT (${visibleLegacySummaryPeriod}) AS quarantined FROM symptom_summary_runs r WHERE (? IS NULL OR r.id < ?) AND NOT EXISTS (SELECT 1 FROM daily_report_revisions d WHERE d.run_id = r.id) AND ${visibleSummary} ORDER BY r.id DESC LIMIT 10`,
        [before ?? null, before ?? null],
      );
      return rows.rows.flatMap<
        import('../diseaseHypotheses/savedSummaries').SavedSummaryListItem
      >(row => {
        if (
          typeof row.id !== 'string' ||
          typeof row.created_at !== 'string' ||
          typeof row.model_name !== 'string'
        )
          return [];
        if (row.quarantined === 1)
          return [
            {
              id: row.id,
              createdAt: row.created_at,
              modelName: row.model_name,
              unavailableReason: 'legacy_period_unverified' as const,
            },
          ];
        const saved = decodeSavedSymptomSummary(row.result_json);
        return [
          {
            id: row.id,
            createdAt: row.created_at,
            modelName: row.model_name,
            ...(saved && hasCompleteSummaryLineage(saved)
              ? {}
              : { inputLineage: 'unknown' as const }),
          },
        ];
      });
    },
    async read(id) {
      await ensure();
      const result = await database.execute(
        `SELECT r.result_json FROM symptom_summary_runs r WHERE r.id = ? AND ${visibleSummary} AND ${visibleLegacySummaryPeriod}`,
        [id],
      );
      return decodeSavedSymptomSummary(result.rows[0]?.result_json);
    },
    async readWithStatus(id) {
      await ensure();
      return readSavedSummaryStatus(database, id);
    },
  };
}
