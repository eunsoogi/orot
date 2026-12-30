import { dailyReportStorageLookup } from './dailyReportStorageLookup';
import type { ReportCalendarReader } from '../aiFeatures/integration/dailyReportSystemCalendar';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { readClearGeneration } from './conversationGeneration';
import { ensureDailyReportSchema } from './dailyReportSchema';
import { validateDailyReportSave } from './dailyReportLineage';
import { invalidDailyReportStatus } from './dailyReportInvalidation';
import { writeDailyReportRevision } from './dailyReportRevisionWrite';
import type {
  DailyReportSave,
  DailyReportSaveStatus,
} from './dailyReportStorageTypes';
export type {
  DailyReportLineage,
  DailyReportSave,
} from './dailyReportStorageTypes';

class DailyReportSaveCancelled extends Error {}

/** The same encrypted summary database serializes both entry points and all revision changes. */
export function createDailyReportStorage(
  database: SqlDatabase,
  calendarReader?: ReportCalendarReader,
) {
  const manualHistory = createManualHistoryRepository(database);
  const ensure = () => ensureDailyReportSchema(database);
  const lookup = dailyReportStorageLookup(
    database,
    manualHistory,
    ensure,
    calendarReader,
  );
  /** Save the report as it was made. Its records may have changed or been
   * deleted since they were read; that never refuses the save. */
  async function save(
    input: DailyReportSave,
    signal?: AbortSignal,
    /** `clearGeneration()` before the run read anything. Local data that was
     * cleared since stays cleared. */
    clearGeneration?: number | null,
  ): Promise<{ readonly status: DailyReportSaveStatus }> {
    const checked = validateDailyReportSave(input);
    if (!checked) return { status: 'error' };
    const stored = JSON.stringify({
      inputLineage: 'complete',
      ...checked,
      lineage: input.lineage,
    });
    const admit = () => {
      if (signal?.aborted) throw new DailyReportSaveCancelled();
    };
    try {
      await ensure();
      let status: DailyReportSaveStatus = 'superseded';
      await database.transaction(async tx => {
        admit();
        if (
          clearGeneration !== undefined &&
          (await readClearGeneration(tx)) !== clearGeneration
        ) {
          status = 'deleted';
          return;
        }
        const invalid = await tx.execute(
          'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
          [input.runId],
        );
        if (invalid.rows.length) {
          status = await invalidDailyReportStatus(tx, input.runId);
          return;
        }
        const existing = (
          await tx.execute(
            'SELECT result_json FROM symptom_summary_runs WHERE id = ?',
            [input.runId],
          )
        ).rows[0];
        const prior = (
          await tx.execute(
            'SELECT identity_key FROM daily_report_revisions WHERE run_id = ?',
            [input.runId],
          )
        ).rows[0];
        const head = (
          await tx.execute(
            'SELECT active_run_id, revision, deleted FROM daily_report_heads WHERE identity_key = ?',
            [checked.context.identity.key],
          )
        ).rows[0];
        if (existing || prior) {
          if (
            typeof existing?.result_json === 'string' &&
            stableJson(JSON.parse(existing.result_json)) ===
              stableJson(JSON.parse(stored)) &&
            prior?.identity_key === checked.context.identity.key
          ) {
            if (head?.active_run_id === input.runId) status = 'reused';
          } else if (!existing && prior) status = 'deleted';
          else throw new Error('Run identity conflict.');
          return;
        }
        if (input.mode.kind === 'initial' && head) {
          if (head.deleted === 1) status = 'deleted';
          return;
        }
        if (
          input.mode.kind === 'revise' &&
          (!head || (head.active_run_id ?? null) !== input.mode.expectedRunId)
        )
          return;
        await writeDailyReportRevision(tx, input, checked, head, stored);
        admit();
        // Native commit is synchronous, so no later cancellation can enter
        // between this check and the commit.
        tx.commit();
        status = 'saved';
      });
      return { status };
    } catch (error) {
      return {
        status:
          error instanceof DailyReportSaveCancelled ? 'cancelled' : 'error',
      };
    }
  }
  return { lookup, save, clearGeneration: () => readClearGeneration(database) };
}
