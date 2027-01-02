import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { SqlDatabase } from '@orot/storage';
import { dateKey } from '../../healthEvidence/healthContext/calendarDate';
import {
  pairedPatternPressure,
  pressureSelectors,
} from '../../healthEvidence/healthContext/healthPatternPairedPressure';
import { HEALTH_PATTERN_PROJECTION } from '../../healthEvidence/healthContext/healthPatternPairing';
import {
  workoutPressurePlan,
  workoutDateForPressureDay,
} from '../../healthEvidence/healthContext/healthPatternWorkoutPressureCohorts';
import { readPatternScopedQuantity } from '../../healthEvidence/healthContext/readPatternScopedQuantity';
import { readSelectedPatternWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { selectedPatternStockWindow } from './selectedPatternStockSnapshot';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import {
  buildSelectedPatternRegistry,
  measuredRecords,
} from './selectedPatternObservationRegistry';
import { projectSelectedPatternWorkoutEvidence } from './selectedPatternWorkoutEvidence';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

const nonComparable = { status: 'non-comparable' } as const;
const denied = { status: 'denied' } as const;

/** This is an observational civil-day cohort, not an exercise response.
 * The other pressure component proves identity but never becomes a reference. */
export function createSelectedPatternWorkoutPressureReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const selected = workoutPressurePlan(plan);
    if (!selected) return nonComparable;
    const { window } = scope;
    const validated = selectedPatternStockWindow(window, 92, true);
    if (!validated) return nonComparable;
    const { formatter } = validated;
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
        const wholeDays = healthContextDays(window).filter(day => !day.partial);
        if (!wholeDays.length) return;
        const pressureRead = await readPatternScopedQuantity(
          tx,
          wholeDays,
          signal,
          'pattern-point-measurements',
          undefined,
          false,
          undefined,
          undefined,
          [
            {
              ...pressureSelectors['systolic-pressure'],
              ...(selected.pressure === 'systolic-pressure'
                ? { capture: true as const }
                : {}),
            },
            {
              ...pressureSelectors['diastolic-pressure'],
              ...(selected.pressure === 'diastolic-pressure'
                ? { capture: true as const }
                : {}),
            },
          ],
        );
        if (!current() || pressureRead.truncated) return;
        const pressure = pairedPatternPressure(
          pressureRead.series,
          selected.pressure,
        );
        if (!pressure || !pressure.source.split(':').every(Boolean)) return;
        const points = pressure.points.flatMap(point =>
          point.selectedSingleRecord
            ? [{ point, record: point.selectedSingleRecord }]
            : [],
        );
        if (points.length < plan.minimumComparablePairs) return;
        const exposureDay = (pressureDay: string) =>
          workoutDateForPressureDay(pressureDay, selected.alignment);
        const dates = new Set(
          points.map(({ point }) => exposureDay(point.date)),
        );
        const workout = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          selected.workout,
          dates,
          signal,
        );
        if (!workout || !current()) return;
        const workoutDates = new Set(
          workout.days.map(day => dateKey(formatter, Date.parse(day.from))),
        );
        const matched = points.filter(({ point }) =>
          workoutDates.has(exposureDay(point.date)),
        );
        if (
          matched.length !== workout.days.length ||
          matched.length < plan.minimumComparablePairs
        )
          return;
        return { workout, sourceKey: pressure.source, matched };
      },
      patternScopedSelection(plan.id, scope.window, ['quantity', 'workout']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { workout, sourceKey, matched } = snapshot.value;
    const evidence = await buildSelectedPatternRegistry(
      database,
      [...workout.records, ...measuredRecords(matched)],
      input,
    );
    if (!evidence) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return denied;
    const { registry, references } = evidence;
    const exposure = projectSelectedPatternWorkoutEvidence(
      database,
      workout,
      scope,
      evidence,
      snapshot,
    );
    if (!exposure || matched.some(({ record }) => !references.has(record.id)))
      return nonComparable;
    return {
      status: 'ready',
      registry,
      exposure,
      outcome: {
        scope,
        metric: selected.pressure,
        projection: HEALTH_PATTERN_PROJECTION[selected.pressure],
        sourceKey,
        unit: 'mmHg',
        observations: matched.map(({ point, record }) => ({
          from: point.firstAt,
          through: point.lastAt,
          sourceKey,
          count: 1,
          value: point.latest,
          references: [references.get(record.id)!],
        })),
      },
      reproveScope: snapshot.reproveScope,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    };
  };
}
