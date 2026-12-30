import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import {
  dailyScopedSnapshotIssued,
  sameDailyScopedSnapshotReceipt,
} from '../../healthEvidence/healthContext/dailyReportScopedProofRegistry';
import { dailyReadAt, type DailyRead } from './dailyReportReadPolicy';
import { dailySnapshotReadSession } from './dailyReportReadContinuation';
import { stableJson } from './evidenceUtils';

type Reads = ReadonlyMap<number, DailyRead>;

/** The actual metadata projection owns its original local snapshot. Never add
 * a scope receipt, raw snapshot or native database identity to model JSON. */
const origins = new WeakMap<Reads, DailyReportSnapshotResult>();

export function rememberDailyReadOrigin(
  reads: Reads,
  snapshot: DailyReportSnapshotResult,
) {
  origins.set(reads, snapshot);
}
export function dailyReadOrigin(reads: Reads) {
  return origins.get(reads);
}

/** The stock stamp also carries the global deletion counter. Only after
 * the same original live A receipt proved all exact records, lineage, values
 * and coverage may the duplicate raw-counter comparison be redundant.
 * Preserve every other projected field, including full document span metadata.
 * This is comparison-only; neither source snapshot nor read stamp is changed. */
const content = (read: DailyRead) => ({
  ...read,
  stamp: null,
  span: read.span ? { ...read.span, stamp: null } : undefined,
});

export function matchesDailyReadAfterProof(input: {
  original: DailyReportSnapshotResult;
  latest: DailyReportSnapshotResult;
  read: DailyRead;
  groups: readonly (readonly number[])[];
  day: DailyReportCalendarWindow;
}) {
  const { original, latest, read, groups, day } = input;
  const scoped =
    dailyScopedSnapshotIssued(original) || dailyScopedSnapshotIssued(latest);
  if (scoped && !sameDailyScopedSnapshotReceipt(original, latest)) return false;
  const actual = dailyReadAt(latest, groups, day, read.index);
  if (!actual || actual.name !== read.name || actual.index !== read.index)
    return false;
  if (!scoped)
    return (
      actual.stamp === read.stamp &&
      stableJson(actual.span) === stableJson(read.span)
    );

  // The original local read must still be the exact admitted row; no shaped
  // object or equal final bytes from another scope supplies this authority.
  const admitted = dailyReadAt(original, groups, day, read.index);
  if (!admitted || stableJson(admitted) !== stableJson(read)) return false;
  if (
    original.sourceSnapshot.deletionGeneration ===
    latest.sourceSnapshot.deletionGeneration
  )
    return stableJson(actual) === stableJson(read);
  return stableJson(content(actual)) === stableJson(content(read));
}

/** The ordinary graph starts with no projected-as-read indexes. Keep the
 * existing session's exact offers, used array and legacy comparison; only a
 * live original receipt changes how previously admitted reads are checked. */
export function dailyScopedOrdinaryReadSession(
  original: DailyReportSnapshotResult,
  groups: readonly (readonly number[])[],
  day: DailyReportCalendarWindow,
) {
  const session = dailySnapshotReadSession(original, groups, day, []);
  return {
    ...session,
    matches(latest: DailyReportSnapshotResult) {
      if (
        !dailyScopedSnapshotIssued(original) &&
        !dailyScopedSnapshotIssued(latest)
      )
        return session.matches(latest);
      return (
        sameDailyScopedSnapshotReceipt(original, latest) &&
        session.used.every(read =>
          matchesDailyReadAfterProof({
            original,
            latest,
            read,
            groups,
            day,
          }),
        )
      );
    },
  };
}
