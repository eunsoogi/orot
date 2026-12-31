import { currentEvidenceCondition } from '../evidenceCandidateScope';
import { scopedStockRowPredicate } from './scopedStockRowPredicate';
import { medicationContextSelection } from './medicationQuery';
import { doseHistorySelection } from './doseHistoryQuery';
import type { HealthContextDay, HealthContextWindow } from './types';

export function scopedMedicationMutationPredicates(
  window: HealthContextWindow,
  days: readonly HealthContextDay[],
) {
  const { selection, parameters } = medicationContextSelection(
    window,
    days,
    true,
  );
  const definitions = scopedStockRowPredicate({
    table: 'medication_definitions',
    recordKind: 'medication_definition',
    parameters,
    sql:
      selection +
      " SELECT 1 FROM catalog WHERE source='healthkit_registration'",
    current: currentEvidenceCondition('medication_definition'),
  });
  const assertions = scopedStockRowPredicate({
    table: 'medication_assertions',
    recordKind: 'medication_assertion',
    parameters,
    sql:
      selection +
      " SELECT 1 FROM catalog WHERE source<>'healthkit_registration'",
    current: currentEvidenceCondition('medication_assertion'),
  });
  const doses = scopedStockRowPredicate({
    table: 'dose_events',
    recordKind: 'dose_event',
    parameters,
    sql: selection + ' SELECT 1 FROM scoped_doses',
    current: currentEvidenceCondition('dose_event').replaceAll('r.id', 'd.id'),
  });
  if (!window.doseHistory) return [definitions, assertions, doses];
  const history = doseHistorySelection(window, true);
  // A named page qualifies names before pagination. For an unnamed page use
  // the exact returned dose page+1 relation, including absent/hidden links that
  // would resolve if the candidate parent row were inserted or unmarked.
  const parents = [
    [
      'medication_definitions',
      'medication_definition',
      'm',
      'scoped_definition_id',
    ],
    [
      'medication_assertions',
      'medication_assertion',
      'a',
      'scoped_assertion_id',
    ],
  ] as const;
  return [
    definitions,
    assertions,
    doses,
    ...parents.map(([table, recordKind, alias, column]) => {
      const named = history.selection.medicationName !== undefined;
      const current = currentEvidenceCondition(recordKind).replaceAll(
        'r.id',
        alias + '.id',
      );
      return scopedStockRowPredicate({
        table,
        recordKind,
        parameters: named
          ? history.parameters.slice(0, history.rangeParameterCount)
          : history.parameters,
        sql: named
          ? `SELECT 1 FROM dose_events d ${history.joins} WHERE ${history.range} AND ${alias}.id IS NOT NULL`
          : `SELECT 1 FROM (${history.sql}) selected WHERE selected.${column} IS NOT NULL`,
        current,
      });
    }),
  ];
}
