import { compareTimestamps, TimestampSchema } from '@orot/domain';
import type { JsonObject } from '@orot/model-runtime';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';

/** Reject any health-context request whose relative day count or explicit window
 * reaches outside the report's authorized calendar day `[fromInclusive, effectiveCutoff)`. */
export function isHealthRequestInDailyWindow(
  day: DailyReportCalendarWindow,
  parsed: JsonObject,
): boolean {
  if (typeof parsed.days === 'number' && parsed.days > 1) return false;
  const window = parsed.window as
    { fromInclusive?: string; toExclusive?: string } | undefined;
  if (!window) return true;
  const from = TimestampSchema.safeParse(window.fromInclusive);
  const to = TimestampSchema.safeParse(window.toExclusive);
  if (!from.success || !to.success) return false;
  return (
    compareTimestamps(from.data, to.data) < 0 &&
    compareTimestamps(from.data, day.interval.fromInclusive) >= 0 &&
    compareTimestamps(to.data, day.interval.toExclusive) <= 0 &&
    compareTimestamps(from.data, day.effectiveCutoff) < 0
  );
}

/** Search the admitted day facts by overlap; the facts themselves retain
 * their original observed sample grain and exact receipts. */
export function dailyRequestedHealthWindow(
  day: DailyReportCalendarWindow,
  parsed: JsonObject,
) {
  const window = parsed.window as
    { fromInclusive?: string; toExclusive?: string } | undefined;
  const from = TimestampSchema.safeParse(window?.fromInclusive);
  const to = TimestampSchema.safeParse(window?.toExclusive);
  if (
    !from.success ||
    !to.success ||
    compareTimestamps(from.data, to.data) >= 0
  )
    return;
  const requested = { fromInclusive: from.data, toExclusive: to.data };
  if (!isHealthRequestInDailyWindow(day, parsed)) return { requested };
  return {
    requested,
    effective: {
      fromInclusive: from.data,
      toExclusive:
        compareTimestamps(to.data, day.effectiveCutoff) > 0
          ? day.effectiveCutoff
          : to.data,
    },
  };
}

export function dailyFactWindowRelation(
  snapshot: DailyReportSnapshotResult,
  members: readonly number[],
  window: { fromInclusive: string; toExclusive: string },
) {
  const rows = members.map(
    position => snapshot.sourceSnapshot.records[position],
  );
  const { fromInclusive: from, toExclusive: to } = window;
  const within = rows.every(
    row =>
      row &&
      compareTimestamps(row.occurrence.startInclusive, from) >= 0 &&
      compareTimestamps(row.occurrence.startInclusive, to) < 0 &&
      (!row.occurrence.endExclusive ||
        compareTimestamps(row.occurrence.endExclusive, to) <= 0),
  );
  const overlaps = rows.some(
    row =>
      row &&
      compareTimestamps(row.occurrence.startInclusive, to) < 0 &&
      (row.occurrence.endExclusive
        ? compareTimestamps(row.occurrence.endExclusive, from) > 0
        : compareTimestamps(row.occurrence.startInclusive, from) >= 0),
  );
  return { within, overlaps };
}
