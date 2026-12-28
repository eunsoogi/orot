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
