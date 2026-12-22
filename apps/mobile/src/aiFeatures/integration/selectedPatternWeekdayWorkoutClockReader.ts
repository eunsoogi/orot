import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import { readHealthPatternWorkoutDays } from '../../healthEvidence/healthContext/healthPatternWorkoutAggregate';
import {
  weekdayWorkoutClockAvailability,
  weekdayWorkoutClockMetric,
} from '../../healthEvidence/healthContext/healthPatternWeekdayWorkoutClock';
import { readSelectedPatternWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import { projectSelectedPatternWorkoutEvidence } from './selectedPatternWorkoutEvidence';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

const nonComparable = { status: 'non-comparable' } as const;

/** Share one original civil-day workout clock series across both slots. The
 * existing comparator alone partitions observed local weekdays/weekends. */
export function createSelectedPatternWeekdayWorkoutClockReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const metric = weekdayWorkoutClockMetric(plan);
    if (!metric) return nonComparable;
    const { from, to } = validateHealthContextWindow(scope.window);
    if (
      to - from > 57 * 86_400_000 ||
      scope.window.typedHeartRateCategory ||
      scope.window.doseHistory
    )
      return nonComparable;
    const days = healthContextDays(scope.window).filter(day => !day.partial);
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current) => {
        if (!days.length) return;
        const observed = await readHealthPatternWorkoutDays(
          tx,
          days,
          scope.window.dataAvailableThrough,
        );
        if (!current()) return;
        const eligibility = weekdayWorkoutClockAvailability(
          observed,
          item => item === plan,
          selectedPatternMemberLimit(scope.window),
        );
        if (!eligibility.some(item => item.planId === plan.id)) return;
        const dates = new Set(
          [...observed].flatMap(([date, workout]) =>
            workout.clockBounds ? [date] : [],
          ),
        );
        const clocks = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          metric,
          dates,
          input.signal,
        );
        if (!clocks || !current() || clocks.days.length !== dates.size) return;
        return clocks;
      },
    );
    if (snapshot.status !== 'ready') return snapshot;
    const evidence = buildSelectedPatternRegistry(
      database,
      snapshot.value.records,
      input.signal,
    );
    if (!evidence) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const exact = projectSelectedPatternWorkoutEvidence(
      database,
      snapshot.value,
      scope,
      evidence,
      snapshot,
    );
    if (!exact) return nonComparable;
    return {
      status: 'ready',
      registry: evidence.registry,
      exposure: exact,
      outcome: exact,
      reproveScope: snapshot.reproveScope,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    };
  };
}
