import type { DailyReportIdentity } from '@orot/domain';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { DailyReportLookup } from '../../storage/dailyReportStorageTypes';

export type OverviewDailyReportState =
  | { readonly status: 'loading' | 'empty' | 'error' }
  | {
      readonly status: 'saved';
      readonly value: Extract<DailyReportLookup, { status: 'saved' }>;
    };

/** Confirm the exact current saved report and its source graph before display.
 * An unavailable source or changed revision is not an empty day. */
export async function readOverviewDailyReport(input: {
  identity: DailyReportIdentity;
  feature: Pick<NonNullable<AiFeatureServices['dailyReport']>, 'lookup'>;
  resolve: NonNullable<AiFeatureServices['dailyReportSources']>;
  signal: AbortSignal;
  current: () => boolean;
}) {
  const { identity, feature, resolve, signal, current } = input;
  const before = await feature.lookup(
    identity,
    signal,
    'overview-presentation',
  );
  if (!current()) return undefined;
  if (before.status !== 'saved')
    return {
      status:
        before.status === 'missing' || before.status === 'deleted'
          ? ('empty' as const)
          : ('error' as const),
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
        value: { ...after, presentationOwner: before.presentationOwner },
      }
    : { status: 'error' as const };
}
