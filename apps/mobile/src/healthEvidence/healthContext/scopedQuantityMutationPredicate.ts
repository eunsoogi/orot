import { localQueryTimestampKey } from '@orot/storage';
import { healthContextCalendarParameter } from './calendarSql';
import {
  healthQuantityDailySql,
  type HealthQuantityFamily,
} from './quantityDailySql';
import { bindHealthPatternPoints } from './healthPatternPointFilter';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import {
  scopedRowPredicate,
  type ScopedMutationScalar,
} from './scopedMutationSql';
import type { HealthContextDay, HealthPatternQuantitySelector } from './types';

export type ScopedQuantityMutationInput = Readonly<{
  days: readonly HealthContextDay[];
  family: HealthQuantityFamily;
  dataAvailableThrough?: string;
  indexedLatest?: boolean;
  calendarTimestampKeys?: string;
  selectedPoints?: readonly HealthPatternQuantitySelector[];
}>;

/** Use the exact stock raw admission CTE, not a second concept/time policy.
 * The physical one-row relation is local to the trigger predicate; the
 * non-presentation raw query has no canonical display-alias dependency. */
export function scopedQuantityMutationPredicate(
  input: ScopedQuantityMutationInput,
) {
  const {
    days,
    family,
    dataAvailableThrough,
    indexedLatest = false,
    calendarTimestampKeys,
    selectedPoints,
  } = input;
  if (!days.length) return;
  const cutoff =
    dataAvailableThrough === undefined
      ? undefined
      : localQueryTimestampKey(dataAvailableThrough);
  const parameters: ScopedMutationScalar[] = [
    calendarTimestampKeys ?? healthContextCalendarParameter(days),
    localQueryTimestampKey(days[0]!.fromInclusive),
    localQueryTimestampKey(days.at(-1)!.toExclusive),
  ];
  if (cutoff !== undefined) parameters.push(cutoff);
  const pointParameter = selectedPoints
    ? bindHealthPatternPoints(selectedPoints, parameters)
    : undefined;
  const ctes = healthQuantityDailySql(
    family,
    cutoff !== undefined,
    indexedLatest,
    undefined,
    'raw',
    pointParameter,
  );
  const current = currentEvidenceCondition('health_observation');
  if (!ctes.includes(current)) return;
  return scopedRowPredicate({
    table: 'health_observations',
    recordKind: 'health_observation',
    parameters,
    query(rowSource, includeCurrent) {
      // The trusted stock raw CTE only reads this ordinary quantity relation.
      // Its marker admission is the same shared function, optionally omitted
      // for potential membership lookups from marker event identities.
      return (
        'WITH health_observations AS (SELECT * FROM ' +
        rowSource +
        '), ' +
        (includeCurrent ? ctes : ctes.replaceAll(current, '1')) +
        ' SELECT 1 FROM observations'
      );
    },
  });
}
