import { pendingPresentationRead } from '../../storage/pendingPresentationRead';
import type { OverviewDailyPublication } from './overviewDailyPublication';
import type { DailyReportIdentity } from '@orot/domain';
import type { DailyReportRegeneration } from '../../aiFeatures/integration/conversationIntent';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { DailyReportLookup } from '../../storage/dailyReportStorageTypes';

export type OverviewDailyReportState = (
  | { readonly status: 'loading' | 'empty' }
  | { readonly status: 'error'; readonly failure?: 'generation' }
  | { readonly status: 'unavailable'; readonly value: DailyReportRegeneration }
  | {
      readonly status: 'saved';
      readonly value: Extract<DailyReportLookup, { status: 'saved' }>;
    }
) & { readonly presentationOwner?: () => boolean };

/** Whether the card already shows the saved report of the day `key`. */
export function shownToday(shown: OverviewDailyReportState, key: string) {
  return (
    (shown.status === 'saved' || shown.status === 'unavailable') &&
    shown.value.context.identity.key === key &&
    shown.presentationOwner?.() !== false
  );
}

/** One saved report as it stands: a new analysis or revision is another one. */
export function savedSummaryKey(shown: OverviewDailyReportState | undefined) {
  return shown?.status === 'saved' || shown?.status === 'unavailable'
    ? JSON.stringify([shown.value.runId, shown.value.revision])
    : undefined;
}

/** The saved report as committed. With `resolve`, a caller that hands the
 * report to the model also confirms its source graph and current revision;
 * At a Glance passes none and runs no check. */
export async function readOverviewDailyReport(input: {
  identity: DailyReportIdentity;
  feature: Pick<NonNullable<AiFeatureServices['dailyReport']>, 'lookup'>;
  resolve?: NonNullable<AiFeatureServices['dailyReportSources']>;
  signal: AbortSignal;
  current: () => boolean;
}): Promise<OverviewDailyReportState | undefined> {
  const { identity, feature, resolve, signal, current } = input;
  const before = await feature.lookup(
    identity,
    signal,
    'overview-presentation',
  );
  if (!current()) return undefined;
  if (before.presentationOwner?.() === false)
    return { status: 'error', presentationOwner: before.presentationOwner };
  if (before.status === 'missing' || before.status === 'deleted')
    return { status: 'empty', presentationOwner: before.presentationOwner };
  if (before.status === 'stale' && !resolve)
    return {
      status: 'unavailable',
      value: {
        runId: before.runId,
        revision: before.revision,
        context: { identity },
      },
      presentationOwner: before.presentationOwner,
    };
  if (before.status !== 'saved') return { status: 'error' };
  if (!resolve)
    return {
      status: 'saved',
      value: before,
      presentationOwner: before.presentationOwner,
    };
  const sources = await resolve(
    identity,
    before.runId,
    before.revision,
    signal,
  );
  if (!current()) return undefined;
  if (sources.status !== 'current') return { status: 'error' as const };
  const after = await feature.lookup(identity, signal);
  if (!current()) return undefined;
  return after.status === 'saved' &&
    after.context.identity.key === identity.key &&
    before.presentationOwner?.() !== false &&
    after.runId === before.runId &&
    after.revision === before.revision
    ? {
        status: 'saved' as const,
        value: after,
        presentationOwner: before.presentationOwner,
      }
    : { status: 'error' as const };
}

/** Completing the scene proof must not reread an already displayed report. */
export function startOverviewDailyPresentation(
  input: Parameters<typeof readOverviewDailyReport>[0],
  publication: OverviewDailyPublication | undefined,
  display: (next: OverviewDailyReportState) => void,
  failed: () => void,
) {
  let result: OverviewDailyReportState | undefined;
  const stop = pendingPresentationRead(async signal => {
    const current = () => !signal.aborted && input.current();
    if (!current()) return;
    const nomination = publication?.beginRead(current, signal);
    try {
      if (!result) {
        const next = await readOverviewDailyReport({
          ...input,
          signal,
          current,
        });
        if (!next || !current()) return;
        result = next;
        display(next);
      }
      await nomination?.publish(result);
    } catch {
      if (!current()) return;
      nomination?.fail();
      if (!result) failed();
    }
  }, failed);
  input.signal.addEventListener('abort', stop, { once: true });
}
