import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import { readHealthPatternStepMembership } from '../../healthEvidence/healthContext/healthPatternStepAggregate';
import {
  weekdayWeekendAvailability,
  weekdayWeekendMetric,
} from '../../healthEvidence/healthContext/healthPatternWeekdayWeekend';
import { readSelectedPatternStepOperand } from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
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
          input.signal,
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
    const source = buildSelectedPatternRegistry(
      database,
      operand.records,
      input.signal,
    );
    if (!source) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const series = projectSelectedPatternStepEvidence(
      database,
      operand,
      scope,
      source.registry,
      source.references,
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
