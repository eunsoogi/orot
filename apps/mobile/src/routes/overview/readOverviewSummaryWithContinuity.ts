import type { SqlDatabase } from '@orot/storage';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { StartupReportHandoff } from './startupReportHandoff';
import { readOverviewHealthSummary } from './overviewHealthSummaryRead';

export async function readWithOverviewSummaryContinuity(
  open: (
    reusableOwner?: SqlDatabase,
  ) => ReturnType<Parameters<typeof readOverviewHealthSummary>[0]>,
  lease: Parameters<typeof readOverviewHealthSummary>[1],
  candidate: Parameters<typeof readOverviewHealthSummary>[2],
  current: () => boolean,
  startup?: StartupReportHandoff,
) {
  if (!current()) return {};
  const original = startup?.summary;
  const matches = candidate
    ? original?.target.turnId === candidate.id &&
      stableJson(original.result.reference) ===
        stableJson(candidate.reference) &&
      (!candidate.revision ||
        candidate.revision === original.target.summary?.revision)
    : original !== undefined;
  const reusable =
    matches && startup?.matchesLease(lease) && startup.current()
      ? startup
      : undefined;
  const storage = await open(reusable?.database);
  if (!current()) return {};
  // A startup result read on this exact owner with no write since then is
  // adopted without SQL. Otherwise read once; no per-write proof is held.
  if (
    reusable &&
    storage.databaseOwner &&
    reusable.matchesOwner(storage.databaseOwner, lease)
  )
    return { value: original };
  await storage.prepare?.();
  if (!current()) return {};
  const value = await readOverviewHealthSummary(
    async () => storage,
    lease,
    candidate,
    current,
  );
  return { value };
}
