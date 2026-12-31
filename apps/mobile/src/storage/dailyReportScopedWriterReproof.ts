import type { SqlExecutor } from '@orot/storage';
import { consumeDailyScopedWriterReceipt } from '../healthEvidence/healthContext/dailyReportScopedProofRegistry';
import { readHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { validateDailyReportSave } from './dailyReportLineage';
import type {
  DailyReportSave,
  DailyReportSaveOptions,
} from './dailyReportStorageTypes';

/** Rebase only the exact live scope proven by this actual borrowed writer.
 * Never use a raw deletion-counter change or a shaped callback token as authority. */
export async function validateDailyScopedWriterReproof(
  tx: SqlExecutor,
  input: DailyReportSave,
  checked: NonNullable<ReturnType<typeof validateDailyReportSave>>,
  reprove: NonNullable<DailyReportSaveOptions['liveScopedReproof']>,
) {
  // Positive native scoped admission is required even without counter drift.
  const reproof = await reprove(tx);
  const counters = reproof && consumeDailyScopedWriterReceipt(reproof, tx);
  if (!reproof || !counters) return;
  const actual = await readHealthContextGeneration(tx);
  const original = checked.context.sourceSnapshot;
  if (
    actual.deletionGeneration !== counters.deletionGeneration ||
    actual.mutationGeneration !== counters.mutationGeneration ||
    counters.deletionGeneration < original.deletionGeneration ||
    counters.mutationGeneration < original.mutationGeneration
  )
    return;
  const context = {
    ...checked.context,
    sourceSnapshot: {
      ...original,
      ...counters,
    },
  };
  const refreshed = validateDailyReportSave({ ...input, context });
  if (!refreshed) return;
  return refreshed;
}

/** The exact checked context, report and retained typed lineage are the stored revision. */
export function serializeDailyCheckedReport(
  value: NonNullable<ReturnType<typeof validateDailyReportSave>>,
  lineage: DailyReportSave['lineage'],
) {
  return JSON.stringify({ inputLineage: 'complete', ...value, lineage });
}
