import type { EvidenceReference } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import {
  dateKey,
  dayFormatter,
} from '../../healthEvidence/healthContext/calendarDate';
import type { SleepNightScope } from '../../healthEvidence/healthContext/healthPatternSleepNights';
import {
  readSelectedPatternSleepOperand,
  type SelectedEpisode,
  type SleepOperand,
} from '../../healthEvidence/healthContext/selectedPatternSleepOperand';
import { projectSelectedPatternSleepOperand } from '../../healthEvidence/healthContext/selectedPatternSleepSeries';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import { registerSelectedPatternMemberGroup } from './selectedPatternMemberEvidence';
import type { SelectedPatternEvidence } from './selectedPatternObservationRegistry';

/** One openable receipt for a complete night, used when citing every sleep
 * record would exceed the shared reference budget. */
export function selectedSleepNightReceipt({
  database,
  owner,
  scope,
  operand,
  evidence,
  snapshot,
  nights,
}: {
  database: SqlDatabase;
  owner: ProtectedPatternOwner;
  scope: SleepOperand['scope'];
  operand: SleepOperand;
  evidence: SelectedPatternEvidence;
  snapshot: Readonly<{
    reproveSourceOwner(signal: AbortSignal): Promise<boolean>;
    reproveScope(signal: AbortSignal): Promise<boolean>;
  }>;
  nights?: SleepNightScope;
}): (episode: SelectedEpisode) => EvidenceReference | undefined {
  return episode =>
    registerSelectedPatternMemberGroup(database, evidence.registry, {
      idPrefix: 'selected-pattern-sleep:',
      locatorKind: 'selected_pattern_sleep_members',
      content: 'App-verified complete sleep episode contributors.',
      measurement: [
        operand.metric,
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
          dayFormatter(scope.window.timeZone),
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
              operand.metric,
              new Set([wake]),
              signal,
              nights,
            ),
        );
        if (current.status !== 'ready' || current.value.episodes.length !== 1)
          return false;
        const next = current.value.episodes[0]!;
        const members = new Set(episode.members.map(record => record.id));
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
    });
}

/** Cite each sleep record on its own, and let a result with too many of them
 * cite a night once. Only that result issues the night's receipt. */
export function projectSelectedPatternSleepEvidence(
  input: Parameters<typeof selectedSleepNightReceipt>[0],
) {
  return projectSelectedPatternSleepOperand(
    input.operand,
    input.scope,
    input.evidence.references,
    input.evidence.current,
    undefined,
    selectedSleepNightReceipt(input),
  );
}
