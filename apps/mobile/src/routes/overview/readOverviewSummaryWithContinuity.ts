import type { SqlDatabase } from '@orot/storage';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { StartupReportHandoff } from './startupReportHandoff';
import { readOverviewHealthSummary } from './overviewHealthSummaryRead';
import { traceOverviewCard } from '../../storage/overviewCardTrace';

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
  // A failed save belongs to the live turn. Opening the archive first can
  // bury the only retry beneath an unrelated read error.
  if (candidate?.unsaved)
    return { value: { status: 'unsaved', reason: candidate.unsaved } as const };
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
  const trace = traceOverviewCard(
    'health_summary',
    reusable ? 'startup' : 'live',
  );
  try {
    const result = await readTraced(trace, open, reusable, original, {
      lease,
      candidate,
      current,
    });
    if ('value' in result) {
      const value = result.value;
      trace.settle(
        value === undefined
          ? 'unavailable'
          : value === null
            ? 'empty'
            : value.status === 'saved'
              ? 'shown'
              : 'unavailable',
        value === undefined
          ? 'none_displayable'
          : value?.status === 'unsaved'
            ? 'unsaved'
            : undefined,
        result.owner,
      );
    }
    return 'value' in result ? { value: result.value } : {};
  } catch (error) {
    trace.fail(error);
    throw error;
  }
}

async function readTraced(
  trace: ReturnType<typeof traceOverviewCard>,
  open: Parameters<typeof readWithOverviewSummaryContinuity>[0],
  reusable: StartupReportHandoff | undefined,
  original: StartupReportHandoff['summary'],
  {
    lease,
    candidate,
    current,
  }: {
    lease: Parameters<typeof readOverviewHealthSummary>[1];
    candidate: Parameters<typeof readOverviewHealthSummary>[2];
    current: () => boolean;
  },
): Promise<{
  value?: Awaited<ReturnType<typeof readOverviewHealthSummary>>;
  owner?: SqlDatabase;
}> {
  const storage = await trace.open(() => open(reusable?.database));
  trace.own(storage.databaseOwner);
  if (!current()) return {};
  // A startup result read on this exact owner with no write since then is
  // adopted without SQL. Otherwise read once; no per-write proof is held.
  if (
    reusable &&
    storage.databaseOwner &&
    reusable.matchesOwner(storage.databaseOwner, lease)
  )
    return { value: original, owner: storage.databaseOwner };
  await storage.prepare?.();
  if (!current()) return {};
  const value = await readOverviewHealthSummary(
    async () => storage,
    lease,
    candidate,
    current,
  );
  return { value, owner: storage.databaseOwner };
}
