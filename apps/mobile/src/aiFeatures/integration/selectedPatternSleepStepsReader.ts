import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import { readHealthPatternSleepEpisodes } from '../../healthEvidence/healthContext/healthPatternSleepAggregate';
import { readHealthPatternStepMembership } from '../../healthEvidence/healthContext/healthPatternStepAggregate';
import {
  pairedBeforeBedStepDays,
  pairedSleepStepDays,
  selectedSleepStepsMetric,
  selectedStepsSleepMetric,
} from '../../healthEvidence/healthContext/healthPatternSleepStepsCohort';
import { readSelectedPatternSleepOperand } from '../../healthEvidence/healthContext/selectedPatternSleepOperand';
import { readSelectedPatternStepOperand } from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import { projectSelectedPatternSleepEvidence } from './selectedPatternSleepNightReceipt';
import { projectSelectedPatternStepEvidence } from './selectedPatternStepEvidence';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

const nonComparable = { status: 'non-comparable' } as const;

/** Run only a selected canonical Steps and sleep comparison on the
 * original protected snapshot. Cohort proof precedes contributor lookups. */
export function createSelectedPatternSleepStepsReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const beforeBed = selectedStepsSleepMetric(plan);
    const metric = beforeBed ?? selectedSleepStepsMetric(plan);
    const window = scope.window;
    const { from, to } = validateHealthContextWindow(window);
    if (
      !metric ||
      to - from > 57 * 86_400_000 ||
      window.doseHistory ||
      window.typedHeartRateCategory
    )
      return nonComparable;
    const days = healthContextDays(window);
    const memberLimit = selectedPatternMemberLimit(window);
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
        const episodes = await readHealthPatternSleepEpisodes(tx, days, window);
        if (!current() || !episodes.length) return;
        const steps = await readHealthPatternStepMembership(
          tx,
          days,
          window.dataAvailableThrough,
        );
        if (!current()) return;
        const pairs = beforeBed
          ? pairedBeforeBedStepDays(episodes, steps, memberLimit)
          : pairedSleepStepDays(episodes, steps, metric, memberLimit);
        if (pairs.length < plan.minimumComparablePairs) return;
        const dates = new Set(pairs.map(p => p.episode.wakeDate));
        const stepDates = beforeBed
          ? new Set(pairs.map(p => p.episode.bedtimeDate))
          : dates;
        const sleep = await readSelectedPatternSleepOperand(
          tx,
          scope,
          metric,
          dates,
          signal,
        );
        if (!sleep || !current() || sleep.episodes.length !== dates.size)
          return;
        const observed = await readSelectedPatternStepOperand(
          tx,
          scope,
          stepDates,
          signal,
        );
        return current() && observed?.days.length === stepDates.size
          ? { sleep, observed }
          : undefined;
      },
      patternScopedSelection(plan.id, scope.window, ['sleep', 'steps']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { sleep, observed } = snapshot.value;
    const evidence = await buildSelectedPatternRegistry(
      database,
      [...sleep.records, ...observed.records],
      input,
    );
    if (!evidence) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const sleepSeries = await projectSelectedPatternSleepEvidence({
      database,
      owner,
      scope,
      operand: sleep,
      evidence,
      snapshot,
    });
    const stepsSeries = await projectSelectedPatternStepEvidence(
      database,
      observed,
      scope,
      evidence,
      snapshot,
      Boolean(beforeBed),
    );
    if (!sleepSeries || !stepsSeries) return nonComparable;
    return {
      status: 'ready',
      registry: evidence.registry,
      reproveSourceOwner: snapshot.reproveSourceOwner,
      reproveScope: snapshot.reproveScope,
      exposure: beforeBed ? stepsSeries : sleepSeries,
      outcome: beforeBed ? sleepSeries : stepsSeries,
    };
  };
}
