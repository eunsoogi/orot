import type { parseDailyReportLineage } from './dailyReportLineage';
import type { validateDailyReportCompletion } from './dailyReportValidation';

type Checked = NonNullable<ReturnType<typeof validateDailyReportCompletion>>;
type Lineage = NonNullable<ReturnType<typeof parseDailyReportLineage>>;

/** Decode a saved daily report for display. Its generated content, citation
 * range and lineage were validated when it was saved; showing it again runs
 * none of those checks and reads the stored value as it is. */
export function decodeSavedDailyReport(raw: unknown, identityKey: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { context, report, lineage } = raw as Record<string, unknown>;
  const saved = { context, report } as Checked;
  if (
    !saved.context ||
    !saved.report ||
    !Array.isArray(lineage) ||
    saved.context.identity?.key !== identityKey
  )
    return null;
  return { checked: saved, lineage: lineage as Lineage };
}
