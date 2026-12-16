import {
  dateKey,
  dayFormatter,
} from '../../healthEvidence/healthContext/calendarDate';
import type { SqlDatabase } from '@orot/storage';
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
import { registerSelectedPatternMemberGroup } from './selectedPatternMemberEvidence';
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
          !sleepWeekPartAvailability(episodes, entry => entry === plan).length
        )
          return;
        const mode = sleepWeekPartReferenceMode(episodes);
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
        ? episode =>
            registerSelectedPatternMemberGroup(database, evidence.registry, {
              idPrefix: 'selected-pattern-sleep:',
              locatorKind: 'selected_pattern_sleep_members',
              content: 'App-verified complete sleep episode contributors.',
              measurement: [
                metric,
                episode.from,
                episode.through,
                episode.seconds,
              ],
              ids: episode.members.map(record => record.id),
              records: operand.records,
              references: evidence.references,
              reproveSourceOwner: snapshot.reproveSourceOwner,
              async reproveMembership(signal) {
                if (await snapshot.reproveScope(signal)) return true;
                // New records can extend a complete episode without changing any
                // previously cited row. Reapply the same SQL membership proof.
                const wake = dateKey(
                  dayFormatter(window.timeZone),
                  Date.parse(episode.through),
                );
                const current = await readProtectedPatternSnapshot(
                  database,
                  owner,
                  { signal, isCurrent: owner.isCurrent },
                  tx =>
                    readSelectedPatternSleepOperand(
                      tx,
                      scope,
                      metric,
                      new Set([wake]),
                      signal,
                    ),
                );
                if (
                  current.status !== 'ready' ||
                  current.value.episodes.length !== 1
                )
                  return false;
                const next = current.value.episodes[0]!;
                const members = new Set(
                  episode.members.map(record => record.id),
                );
                return (
                  current.value.sourceKey === operand.sourceKey &&
                  next.from === episode.from &&
                  next.through === episode.through &&
                  next.seconds === episode.seconds &&
                  next.members.length === members.size &&
                  next.members.every(record => members.has(record.id)) &&
                  (await current.reproveScope(signal))
                );
              },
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
