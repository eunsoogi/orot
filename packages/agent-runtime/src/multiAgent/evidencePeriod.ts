import type { AllowedEvidenceScope, EvidenceReference } from './evidenceContracts';
import { comparePreciseTimestamps, isOrderedTimestampRange } from './timestamps';

// Half-open bounds match LocalRecordQueryService so adapters pass time filters without widening.
export interface EvidenceTimeRange {
  readonly fromInclusive: string;
  readonly toExclusive: string;
}

/**
 * The calendar days of a period in the period's own time zone, both included.
 * A day that the period covers only in part is still one of its days. They
 * place a record that has a date and no time; a record with a time always
 * follows the exact time range.
 */
export interface EvidenceLocalDays {
  /** `YYYY-MM-DD` */
  readonly first: string;
  /** `YYYY-MM-DD` */
  readonly last: string;
}

const calendarDate = /^\d{4}-\d{2}-\d{2}$/u;

/** Calendar days are compared as days. No time or time zone is given to a date. */
export function isWithinLocalDays(
  date: string | undefined,
  days: EvidenceLocalDays | undefined,
): boolean {
  return (
    days !== undefined &&
    date !== undefined &&
    calendarDate.test(date) &&
    date >= days.first &&
    date <= days.last
  );
}

/** A record without a time is accepted only by its own date and only when the
 * caller named the days of its period. Without them the exact range decides. */
export function isWithinPeriod(
  reference: Pick<EvidenceReference, 'effectiveTime' | 'effectiveDate'>,
  scope: AllowedEvidenceScope,
): boolean {
  if (!scope.timeRange) return true;
  if (reference.effectiveTime === null)
    return isWithinLocalDays(reference.effectiveDate, scope.localDays);
  const from = comparePreciseTimestamps(reference.effectiveTime, scope.timeRange.fromInclusive);
  const to = comparePreciseTimestamps(reference.effectiveTime, scope.timeRange.toExclusive);
  return from !== undefined && to !== undefined && from >= 0 && to < 0;
}

export function isValidPeriod({ timeRange, localDays }: AllowedEvidenceScope): boolean {
  if (timeRange && !isOrderedTimestampRange(timeRange.fromInclusive, timeRange.toExclusive))
    return false;
  return (
    !localDays ||
    (timeRange !== undefined &&
      isWithinLocalDays(localDays.first, localDays) &&
      isWithinLocalDays(localDays.last, localDays))
  );
}

/** The scope as a model may read it. The local days serve only the checks on
 * this device, so a prompt says no more about the period than its bounds. */
export function modelFacingScope(scope: AllowedEvidenceScope): AllowedEvidenceScope {
  if (!scope.localDays) return scope;
  const visible = { ...scope };
  Reflect.deleteProperty(visible, 'localDays');
  return visible;
}
