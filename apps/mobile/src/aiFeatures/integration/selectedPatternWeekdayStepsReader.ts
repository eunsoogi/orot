import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import { readHealthPatternStepMembership } from '../../healthEvidence/healthContext/healthPatternStepAggregate';
import {
  weekdayWeekendAvailability,
  weekdayWeekendMetric,
} from '../../healthEvidence/healthContext/healthPatternWeekdayWeekend';
import { readSelectedPatternStepOperand } from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import type { ProtectedPatternOwner } from './protectedPatternReadSnapshot';
import { readSelectedPatternWholeDaySnapshot } from './selectedPatternStockSnapshot';
import { projectSelectedPatternStepEvidence } from './selectedPatternStepEvidence';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

const nonComparable = { status: 'non-comparable' } as const;

/** Reuse one exact observed Steps series and its provenance in both service
 * slots. Week-part is an app-calculated date partition, never a stored record. */
export function createSelectedPatternWeekdayStepsReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    if (weekdayWeekendMetric(plan) !== 'steps') return nonComparable;
    const snapshot = await readSelectedPatternWholeDaySnapshot(
      { database, owner, input, plan, scope, topics: ['steps'] },
      async (tx, current, signal, days) => {
        const membership = await readHealthPatternStepMembership(
          tx,
          days,
          scope.window.dataAvailableThrough,
        );
        if (
          !current() ||
          [...membership.values()].reduce(
            (sum, day) => sum + day.packetCount,
            0,
          ) > selectedPatternMemberLimit(scope.window) ||
          !weekdayWeekendAvailability(
            'steps',
            [...membership.keys()],
            item => item === plan,
          ).length
        )
          return;
        const operand = await readSelectedPatternStepOperand(
          tx,
          scope,
          new Set(membership.keys()),
          signal,
        );
        if (
          !operand ||
          !current() ||
          operand.days.length !== membership.size ||
          operand.days.some(
            day => membership.get(day.date)?.packetCount !== day.ids.length,
          )
        )
          return;
        return operand;
      },
    );
    if (snapshot.status !== 'ready') return snapshot;
    const operand = snapshot.value;
    const source = await buildSelectedPatternRegistry(
      database,
      operand.records,
      input,
    );
    if (!source) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const series = await projectSelectedPatternStepEvidence(
      database,
      operand,
      scope,
      source,
      snapshot,
    );
    if (!series) return nonComparable;
    return {
      status: 'ready',
      registry: source.registry,
      exposure: series,
      outcome: series,
      reproveScope: snapshot.reproveScope,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    };
  };
}
