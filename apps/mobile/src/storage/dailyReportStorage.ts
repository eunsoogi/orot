import { dailyReportStorageLookup } from './dailyReportStorageLookup';
import {
  acquireReportCalendarGuard,
  openReportCalendarGuard,
  type ReportCalendarReader,
} from '../aiFeatures/integration/dailyReportSystemCalendar';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { readHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { prepareDailyReportGeneration } from '../healthEvidence/healthContext/dailyReportGenerationPreparation';
import { createSymptomSummaryStorage } from './symptomSummaryStorage';
import { assertRetainedRecordsCurrent } from './retainedRecordFreshness';
import {
  retainedDailyReportRecords,
  validateDailyReportSave,
} from './dailyReportLineage';
import {
  dailyReportCalendarInvalidated,
  invalidateDailyReportRun,
  invalidDailyReportStatus,
} from './dailyReportInvalidation';
import type { DailyReportContext } from '@orot/domain';
import { writeDailyReportRevision } from './dailyReportRevisionWrite';
import type {
  DailyReportSave,
  DailyReportSaveOptions,
  DailyReportSaveResult,
} from './dailyReportStorageTypes';
import {
  checkDailyReportSaveCancellation,
  checkDailyReportSaveFreshness,
  dailyReportSaveFailure,
} from './dailyReportSaveCancellation';
export type {
  DailyReportLineage,
  DailyReportSave,
} from './dailyReportStorageTypes';
const dailyReportSchemaReady = new WeakMap<SqlDatabase, Promise<void>>();

/** Share only schema preparation for the exact open connection. A failed
 * preparation can retry; report data, source proof and authorization never reuse it. */
function ensureDailyReportSchema(database: SqlDatabase): Promise<void> {
  const existing = dailyReportSchemaReady.get(database);
  if (existing) return existing;
  const ready: Promise<void> = (async () => {
    await createSymptomSummaryStorage(database).prepareRetentionGuards();
    await prepareDailyReportGeneration(database);
  })().catch(error => {
    if (dailyReportSchemaReady.get(database) === ready)
      dailyReportSchemaReady.delete(database);
    throw error;
  });
  dailyReportSchemaReady.set(database, ready);
  return ready;
}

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
  async function save(
    input: DailyReportSave,
    signal?: AbortSignal,
    options?: DailyReportSaveOptions,
  ): Promise<DailyReportSaveResult> {
    const initial = validateDailyReportSave(input);
    if (!initial) return { status: 'error' as const };
    const serialized = (value: typeof initial) =>
      JSON.stringify({
        inputLineage: 'complete',
        ...value,
        lineage: input.lineage,
      });
    const guard = await acquireReportCalendarGuard(
      initial.context,
      calendarReader,
      signal,
    );
    if (!guard) return { status: 'stale' };
    try {
      await ensure();
      let status: 'saved' | 'reused' | 'stale' | 'deleted' = 'stale';
      let exactHeadAdmitted = false;
      let mutationOnly = false;
      let refreshedContext: DailyReportContext | undefined;
      await database.transaction(async tx => {
        let checked = initial;
        checkDailyReportSaveCancellation(signal, options?.current);
        const invalid = await tx.execute(
          'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
          [input.runId],
        );
        if (invalid.rows.length) {
          status = await invalidDailyReportStatus(tx, input.runId);
          return;
        }
        if (options?.refreshInsideSave) {
          const generation = await readHealthContextGeneration(tx);
          const original = checked.context.sourceSnapshot;
          if (generation.deletionGeneration !== original.deletionGeneration)
            return;
          if (generation.mutationGeneration > original.mutationGeneration) {
            // Repeat the complete scoped comparison inside the write transaction
            // so an unrelated write between proof and save cannot retire the result.
            const token = await options.refreshInsideSave(tx);
            if (!token) return;
            const context = {
              ...checked.context,
              sourceSnapshot: { ...original, ...token },
            };
            const refreshed = validateDailyReportSave({ ...input, context });
            if (!refreshed) return;
            checked = refreshed;
          }
        }
        const stored = serialized(checked);
        // Direct source validation runs inside the same write transaction as the active pointer.
        const records = retainedDailyReportRecords(input.lineage);
        await assertRetainedRecordsCurrent(tx, records, manualHistory);
        if (!(await guard.revalidate(signal)) || !guard.isCurrent()) return;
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
            status = head?.active_run_id === input.runId ? 'reused' : 'stale';
            if (status === 'reused') {
              exactHeadAdmitted = true;
              if (checked !== initial) refreshedContext = checked.context;
            }
          } else if (!existing && prior) status = 'deleted';
          else throw new Error('Run identity conflict.');
          return;
        }
        const generation = await readHealthContextGeneration(tx);
        if (
          generation.deletionGeneration !==
          checked.context.sourceSnapshot.deletionGeneration
        )
          return;
        if (
          generation.mutationGeneration !==
          checked.context.sourceSnapshot.mutationGeneration
        ) {
          // Only identify an advanced mutation before a write when the expected head still matches.
          checkDailyReportSaveCancellation(signal, options?.current);
          mutationOnly =
            options?.mutationReproof === true &&
            generation.mutationGeneration >
              checked.context.sourceSnapshot.mutationGeneration &&
            (input.mode.kind === 'initial'
              ? !head
              : !!head &&
                head.deleted !== 1 &&
                (head.active_run_id ?? null) === input.mode.expectedRunId);
          return;
        }
        if (input.mode.kind === 'initial' && head) {
          status = head.deleted === 1 ? 'deleted' : 'stale';
          return;
        }
        if (
          input.mode.kind === 'revise' &&
          (!head || (head.active_run_id ?? null) !== input.mode.expectedRunId)
        )
          return;
        await writeDailyReportRevision(tx, input, checked, head, stored);
        const calendarCurrent =
          !checked.context.systemCalendar || (await guard.revalidate(signal));
        // Canonical storage reserves this connection until the native receipt,
        // so a source writer cannot enter between the final read and commit.
        const finalGeneration = await readHealthContextGeneration(tx);
        const snapshot = checked.context.sourceSnapshot;
        checkDailyReportSaveCancellation(signal, options?.current);
        checkDailyReportSaveFreshness(
          finalGeneration.deletionGeneration === snapshot.deletionGeneration &&
            finalGeneration.mutationGeneration ===
              snapshot.mutationGeneration &&
            calendarCurrent &&
            guard.isCurrent(),
        );
        // Native commit is synchronous. No later JS turn can change this owner
        // or the observed Calendar lease between validation and dispatch.
        tx.commit();
        status = 'saved';
        exactHeadAdmitted = true;
        if (checked !== initial) refreshedContext = checked.context;
      });
      if (exactHeadAdmitted) {
        checkDailyReportSaveCancellation(signal, options?.current);
        // Only a positively observed different Calendar digest invalidates
        // the committed exact run, matching strict lookup. Unavailability
        // withholds live publication without poisoning a later recheck.
        if (!guard.isCurrent()) {
          const reread = await openReportCalendarGuard(
            refreshedContext ?? initial.context,
            calendarReader,
            signal,
          );
          if (reread.status === 'ready') reread.guard.dispose();
          checkDailyReportSaveCancellation(signal, options?.current);
          if (dailyReportCalendarInvalidated(reread.status)) {
            await invalidateDailyReportRun(database, input.runId);
            return { status: 'stale' };
          }
          if (reread.status === 'unavailable') return { status: 'unconfirmed' };
        }
      }
      return {
        status,
        ...(refreshedContext ? { refreshedContext } : {}),
        ...(mutationOnly ? { mutationOnly: true as const } : {}),
      };
    } catch (error) {
      return { status: dailyReportSaveFailure(error) };
    } finally {
      guard.dispose();
    }
  }
  return { lookup, save };
}
