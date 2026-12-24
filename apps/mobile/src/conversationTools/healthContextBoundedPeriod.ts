import type {
  EvidenceCoverage,
  EvidenceSearchRequest,
} from '@orot/agent-runtime';
import { compareTimestamps } from '@orot/domain';

type TimeRange = NonNullable<
  EvidenceSearchRequest['allowedScope']['timeRange']
>;

/** Gap names a model sees when a read is held to the caller's period. */
export const healthContextPeriodGaps = {
  limited: 'requested_period_limited_to_allowed_period',
  outside: 'requested_period_outside_allowed_period',
} as const;

/** The part of a requested period inside the period this run may read.
 * Undefined means they do not overlap, so nothing may be read. */
export function withinAllowedPeriod<T extends TimeRange>(
  period: T,
  allowed: TimeRange | undefined,
): { readonly period: T; readonly limited: boolean } | undefined {
  if (!allowed) return { period, limited: false };
  const late =
    compareTimestamps(period.fromInclusive, allowed.fromInclusive) < 0;
  const early = compareTimestamps(period.toExclusive, allowed.toExclusive) > 0;
  const fromInclusive = late ? allowed.fromInclusive : period.fromInclusive;
  const toExclusive = early ? allowed.toExclusive : period.toExclusive;
  if (compareTimestamps(fromInclusive, toExclusive) >= 0) return undefined;
  return {
    period: { ...period, fromInclusive, toExclusive },
    limited: late || early,
  };
}

/** Coverage states the caller's exact bound, and the period that was read only
 * when the read was complete. An unbounded read states neither, as before. */
export function periodCoverage(
  allowed: TimeRange | undefined,
  read?: TimeRange,
): Pick<EvidenceCoverage, 'requestedTimeRange' | 'coveredTimeRange'> {
  if (!allowed) return {};
  return {
    requestedTimeRange: allowed,
    ...(read && {
      coveredTimeRange: {
        fromInclusive: read.fromInclusive,
        toExclusive: read.toExclusive,
      },
    }),
  };
}
