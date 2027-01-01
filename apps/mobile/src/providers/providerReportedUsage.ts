import type { ProviderUsageOwner } from './providerUsage';

/** Provider reporting measurements are independent of a credit grant. Decimal
 * strings retain exact money units from the source, not token pricing estimates. */
export type ProviderReportedMetric =
  | {
      readonly kind: 'tokens' | 'requests';
      readonly amount: string;
      readonly unit: 'count';
    }
  | {
      readonly kind: 'cost_before_credits';
      readonly amount: string;
      readonly unit: 'currency';
      readonly currency: 'USD';
    };

export type ReportingPeriod = Readonly<{
  startingAt: string;
  endingAt: string;
}>;

/** Separate provider field; never use a workspace cap as a credit grant or
 * denominator for a partial or Messages-only cost. */
export type ReportedSpendLimit =
  | {
      readonly status: 'available';
      readonly amount: string;
      readonly currency: string;
    }
  | { readonly status: 'none' | 'unknown' | 'unavailable' | 'failed' };

export type ProviderReportedUsage = {
  readonly owner: ProviderUsageOwner;
  readonly scope: {
    readonly kind: 'workspace';
    readonly organizationId: string;
    readonly workspaceId: string;
    /** Workspace-wide Messages API traffic, never a single API key's usage. */
    readonly product: 'messages_api';
  };
  readonly source: 'organization_analytics';
  readonly period: ReportingPeriod;
  readonly observedAt: number;
  readonly readings: readonly (
    | {
        readonly kind: 'usage' | 'cost';
        readonly status: 'available';
        readonly dataRefreshedAt: string;
        readonly partial: boolean;
        readonly metrics: readonly ProviderReportedMetric[];
      }
    | {
        readonly kind: 'usage' | 'cost';
        readonly status: 'unavailable' | 'failed';
        readonly reason?: 'access' | 'no_data';
      }
  )[];
  readonly spendLimit?: ReportedSpendLimit;
  /** The settled snapshot is usable only while the exact credential and reporting view owner remain; observedAt is historical. */
  readonly isCurrent: () => boolean;
};

export function currentProviderReportedUsage(
  owner: ProviderUsageOwner | undefined,
  value: ProviderReportedUsage | undefined,
  now = Date.now(),
) {
  return value?.owner === owner &&
    value?.isCurrent() === true &&
    Number.isSafeInteger(now) &&
    Number.isSafeInteger(value.observedAt) &&
    value.observedAt >= 0 &&
    value.observedAt <= now
    ? value
    : undefined;
}

/** How the latest settled check ended. A stopped check never settles, so it leaves
 * the previous outcome in place. */
export type ReportedCostOutcome =
  | { readonly status: 'reported' | 'failed' }
  | {
      readonly status: 'refused' | 'no_data';
      readonly period: ReportingPeriod;
      readonly observedAt: number;
    };

/** The last reported cost is kept apart from the latest outcome, so an unsuccessful
 * re-check never removes a verified value. The owner of this record must drop it as a
 * whole when the credential or workspace changes. */
export type ReportedCostRecord = {
  /** Presentation identity, not an authorization witness. A verified measurement
   * is historical display data and must stay bound to this exact view owner. */
  readonly owner: ProviderUsageOwner;
  readonly reported?: ReportedCost;
  readonly spendLimit?: {
    readonly value: ReportedSpendLimit;
    readonly observedAt: number;
  };
  readonly outcome: ReportedCostOutcome;
};

export type ReportedCost = {
  readonly amount: string;
  readonly currency: string;
  readonly period: ReportingPeriod;
  readonly observedAt: number;
  readonly dataRefreshedAt: string;
  readonly partial: boolean;
};

/** A local availability notice is not a provider answer or a checked result. */
export type ReportedCostNotice = {
  readonly owner: ProviderUsageOwner;
  readonly availableAt: number;
};

export type ReportedCostView = {
  readonly state:
    | 'not_checked'
    | 'checking'
    | 'awaiting_period'
    | ReportedCostOutcome['status'];
  readonly availableAt?: number;
  /** Any settled outcome makes the next check a repeat, including a failed one. */
  readonly checkedBefore: boolean;
  /** The last verified cost, also present beside a later state. */
  readonly cost?: ReportedCost;
  /** The provider's own answer when it returned no cost. */
  readonly answer?: Extract<
    ReportedCostOutcome,
    { status: 'refused' | 'no_data' }
  >;
};

function reportedCost(
  value: ProviderReportedUsage | undefined,
): ReportedCost | undefined {
  const reading = value?.readings.find(item => item.kind === 'cost');
  if (!value || reading?.status !== 'available') return;
  const metric = reading.metrics.find(
    item => item.kind === 'cost_before_credits',
  );
  if (!metric) return;
  return {
    amount: metric.amount,
    currency: metric.currency,
    period: value.period,
    observedAt: value.observedAt,
    dataRefreshedAt: reading.dataRefreshedAt,
    partial: reading.partial,
  };
}

/** Records one settled check. A missing value means the read did not complete. */
export function settleReportedCost(
  owner: ProviderUsageOwner,
  previous: ReportedCostRecord | undefined,
  value: ProviderReportedUsage | undefined,
): ReportedCostRecord {
  const current = currentProviderReportedUsage(owner, value);
  const measured = reportedCost(current);
  // Keep the older cost on a failed report, but do not imply an older cap is
  // the currently configured cap after a completed unsuccessful re-check.
  const spendLimit = current?.spendLimit
    ? { value: current.spendLimit, observedAt: current.observedAt }
    : undefined;
  if (measured)
    return {
      owner,
      reported: measured,
      spendLimit,
      outcome: { status: 'reported' },
    };
  const reported = previous?.owner === owner ? previous.reported : undefined;
  const reading = current?.readings.find(item => item.kind === 'cost');
  if (current && reading?.status === 'unavailable' && reading.reason)
    return {
      owner,
      reported,
      spendLimit,
      outcome: {
        status: reading.reason === 'access' ? 'refused' : 'no_data',
        period: current.period,
        observedAt: current.observedAt,
      },
    };
  return { owner, reported, spendLimit, outcome: { status: 'failed' } };
}

/** One presentation for every provider that reports cost. */
export function reportedCostView(input: {
  readonly owner: ProviderUsageOwner | undefined;
  readonly record: ReportedCostRecord | undefined;
  readonly checking: boolean;
  readonly notice?: ReportedCostNotice;
}): ReportedCostView {
  const { owner, checking } = input;
  const record =
    owner && input.record?.owner === owner ? input.record : undefined;
  const now = Date.now();
  const cost =
    record?.reported &&
    Number.isSafeInteger(now) &&
    record.reported.observedAt <= now
      ? record.reported
      : undefined;
  // A reported outcome is only meaningful while its verified value is still current.
  const outcome =
    record?.outcome.status === 'reported' && !cost
      ? undefined
      : record?.outcome;
  const settled = {
    checkedBefore: !!outcome,
    cost,
  };
  if (checking) return { ...settled, state: 'checking' };
  if (owner && input.notice?.owner === owner)
    return {
      ...settled,
      state: 'awaiting_period',
      availableAt: input.notice.availableAt,
    };
  if (!outcome) return { ...settled, state: 'not_checked' };
  return outcome.status === 'refused' || outcome.status === 'no_data'
    ? { ...settled, state: outcome.status, answer: outcome }
    : { ...settled, state: outcome.status };
}
