import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import { readHealthPatternSleepEpisodes } from '../../healthEvidence/healthContext/healthPatternSleepAggregate';
import {
  selectedSleepWeekPartMetric,
  sleepWeekPartAvailability,
  sleepWeekPartReferenceMode,
} from '../../healthEvidence/healthContext/healthPatternSleepWeekParts';
import {
  projectSelectedPatternSleepOperand,
  readSelectedPatternSleepOperand,
} from '../../healthEvidence/healthContext/selectedPatternSleepOperand';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import { selectedSleepNightReceipt } from './selectedPatternSleepNightReceipt';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

/** The same protected, cited sleep series supplies both inputs to the shared
 * civil cohort comparator; there are no synthetic calendar evidence rows. */
export function createSelectedPatternSleepWeekPartsReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const metric = selectedSleepWeekPartMetric(plan);
    if (!metric) return { status: 'non-comparable' };
    const { window } = scope;
    const { from, to } = validateHealthContextWindow(window);
    if (
      to - from > 57 * 86_400_000 ||
      window.typedHeartRateCategory ||
      window.doseHistory ||
      window.dataAvailableThrough
    )
      return { status: 'non-comparable' };

    const memberLimit = selectedPatternMemberLimit(window);
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current) => {
        const episodes = await readHealthPatternSleepEpisodes(
          tx,
          healthContextDays(window),
          window,
        );
        if (
          !current() ||
          !sleepWeekPartAvailability(
            episodes,
            entry => entry === plan,
            memberLimit,
          ).length
        )
          return;
        const mode = sleepWeekPartReferenceMode(episodes, memberLimit);
        if (!mode) return;
        const operand = await readSelectedPatternSleepOperand(
          tx,
          scope,
          metric,
          new Set(episodes.map(episode => episode.wakeDate)),
          input.signal,
        );
        return operand && { operand, mode };
      },
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { operand, mode } = snapshot.value;
    const evidence = buildSelectedPatternRegistry(
      database,
      operand.records,
      input.signal,
    );
    if (!evidence) return { status: 'non-comparable' };
    const series = projectSelectedPatternSleepOperand(
      operand,
      scope,
      evidence.references,
      mode === 'episode'
        ? selectedSleepNightReceipt({
            database,
            owner,
            scope,
            operand,
            evidence,
            snapshot,
          })
        : undefined,
    );
    if (!series) return { status: 'non-comparable' };
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    return {
      status: 'ready',
      registry: evidence.registry,
      reproveSourceOwner: snapshot.reproveSourceOwner,
      reproveScope: snapshot.reproveScope,
      exposure: series,
      outcome: series,
    };
  };
}
