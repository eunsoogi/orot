import { localQueryTimestampKey } from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import { typedHeartRateSelection } from '../typedHeartRateSelection';
import { scopedQuantityMutationPredicate } from './scopedQuantityMutationPredicate';
import { scopedStockRowPredicate } from './scopedStockRowPredicate';
import type { ScopedRowPredicate } from './scopedMutationSql';
import { sleepContextSelection } from './sleepQuery';
import { symptomContextSelection } from './symptomQuery';
import { admittedHeartSql, admittedWorkoutsSql } from './heartActivitySql';
import {
  healthContextCalendarParameter,
  healthContextCalendarSql,
} from './calendarSql';
import { scopedMedicationMutationPredicates } from './scopedMedicationMutationPredicates';
import type {
  HealthContextDay,
  HealthContextTopic,
  HealthContextWindow,
} from './types';

/** Generic heart context is read only when a canonical retained ordinary
 * heart series exists. The exact native event predicate uses that same raw
 * quantity admission; a change that creates/removes it is witnessed by the
 * measurements group itself. Hidden other-heart samples and all admitted
 * workouts matter only for that positively selected heart cohort. */
function withHeartSeries(
  candidate: ScopedRowPredicate,
  measurement: ScopedRowPredicate,
): ScopedRowPredicate {
  const offset = candidate.parameters.length;
  const required = (
    bind: (index: number) => string,
  ) => `EXISTS (SELECT 1 FROM main.health_observations actual_heart
   WHERE lower(json_extract(actual_heart.payload_json,'$.concept'))='heart_rate'
    AND (${measurement.matches('actual_heart', index => bind(offset + index))}))`;
  return {
    ...candidate,
    parameters: [...candidate.parameters, ...measurement.parameters],
    matches: (alias, bind) =>
      `(${candidate.matches(alias, bind)}) AND (${required(bind)})`,
    potential: (alias, bind) =>
      `(${candidate.potential(alias, bind)}) AND (${required(bind)})`,
  };
}

function heartPredicates(
  window: HealthContextWindow,
  days: readonly HealthContextDay[],
  measurement: ScopedRowPredicate,
) {
  const from = localQueryTimestampKey(days[0]!.fromInclusive);
  const to = localQueryTimestampKey(days.at(-1)!.toExclusive);
  const cutoff = window.dataAvailableThrough
    ? localQueryTimestampKey(window.dataAvailableThrough)
    : undefined;
  const through = cutoff ? [cutoff] : [];
  const current = currentEvidenceCondition('health_observation');
  const workout = scopedStockRowPredicate({
    table: 'health_observations',
    recordKind: 'health_observation',
    parameters: [to, from, ...through],
    sql: admittedWorkoutsSql('?', '?', cutoff && '?', 'r.id'),
    current,
  });
  const heart = scopedStockRowPredicate({
    table: 'health_observations',
    recordKind: 'health_observation',
    parameters: [healthContextCalendarParameter(days), from, to, ...through],
    sql: `WITH days(date,from_key,to_key) AS MATERIALIZED (${healthContextCalendarSql})
   ${admittedHeartSql('?', '?', cutoff && '?', false, 'days', true)}`,
    current,
  });
  return [
    withHeartSeries(heart, measurement),
    withHeartSeries(workout, measurement),
  ];
}

export function scopedHealthMutationPredicates(
  topic: HealthContextTopic,
  window: HealthContextWindow,
  days: readonly HealthContextDay[],
): readonly ScopedRowPredicate[] {
  if (window.typedHeartRateCategory !== undefined) {
    if (topic !== 'measurements') return [];
    const { condition, parameters } = typedHeartRateSelection(
      window.typedHeartRateCategory,
      localQueryTimestampKey(window.fromInclusive),
      localQueryTimestampKey(window.toExclusive),
    );
    return [
      scopedStockRowPredicate({
        table: 'health_observations',
        recordKind: 'health_observation',
        parameters,
        sql: `SELECT 1 FROM health_observations r WHERE ${condition}`,
        current: currentEvidenceCondition('health_observation'),
      }),
    ];
  }
  if (!days.length) return [];
  switch (topic) {
    case 'measurements':
    case 'activity': {
      const quantity = scopedQuantityMutationPredicate({
        days,
        family: topic,
        dataAvailableThrough: window.dataAvailableThrough,
      });
      if (!quantity) return [];
      return topic === 'measurements'
        ? [quantity, ...heartPredicates(window, days, quantity)]
        : [quantity];
    }
    case 'sleep': {
      const { selection, parameters } = sleepContextSelection(
        days,
        window.dataAvailableThrough,
        false,
        true,
      );
      return [
        scopedStockRowPredicate({
          table: 'health_observations',
          recordKind: 'health_observation',
          parameters,
          sql: `${selection} SELECT 1 FROM samples WHERE finish>start`,
          current: currentEvidenceCondition('health_observation'),
        }),
      ];
    }
    case 'symptoms': {
      const { latestSelection, latestParameters } = symptomContextSelection(
        days,
        window.dataAvailableThrough,
      );
      const row = scopedStockRowPredicate({
        table: 'symptom_entries',
        recordKind: 'symptom_entry',
        parameters: latestParameters,
        sql: `SELECT 1 ${latestSelection}`,
        current: currentEvidenceCondition('symptom_entry'),
      });
      const matches: ScopedRowPredicate['matches'] = (alias, bind) =>
        `EXISTS (SELECT 1 FROM main.symptom_entries scoped_symptom WHERE scoped_symptom.id=${alias}.id AND (${row.potential('scoped_symptom', bind)}))`;
      return [
        row,
        {
          table: 'legacy_symptom_deleted',
          parameters: row.parameters,
          matches,
          potential: matches,
        },
      ];
    }
    case 'medications':
      return scopedMedicationMutationPredicates(window, days);
  }
}
