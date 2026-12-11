import type { DailyReportIdentity } from '@orot/domain';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { DailyReportLookup } from '../../storage/dailyReportStorageTypes';

export type OverviewDailyReportState = (
  | { readonly status: 'loading' | 'empty' }
  | { readonly status: 'error'; readonly failure?: 'generation' }
  | {
      readonly status: 'saved';
      readonly value: Extract<DailyReportLookup, { status: 'saved' }>;
    }
) & { readonly presentationOwner?: () => boolean };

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
