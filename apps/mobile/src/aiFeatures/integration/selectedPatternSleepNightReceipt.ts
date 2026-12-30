import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  SelectedEpisode,
  SleepOperand,
} from '../../healthEvidence/healthContext/selectedPatternSleepOperand';
import { projectSelectedPatternSleepOperand } from '../../healthEvidence/healthContext/selectedPatternSleepSeries';
import { registerSelectedPatternMemberGroup } from './selectedPatternMemberEvidence';
import type { SelectedPatternEvidence } from './selectedPatternObservationRegistry';

/** One openable receipt for a complete night, used when citing every sleep
 * record would exceed the shared reference budget. */
export function selectedSleepNightReceipt({
  operand,
  evidence,
  snapshot,
}: {
  operand: SleepOperand;
  evidence: SelectedPatternEvidence;
  snapshot: Readonly<{
    reproveSourceOwner(signal: AbortSignal): Promise<boolean>;
  }>;
}): (episode: SelectedEpisode) => EvidenceReference | undefined {
  return episode =>
    registerSelectedPatternMemberGroup(evidence.registry, {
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
    });
}

/** Cite each sleep record on its own, and let a result with too many of them
 * cite a night once. Only that result issues the night's receipt. */
export function projectSelectedPatternSleepEvidence(
  input: Parameters<typeof selectedSleepNightReceipt>[0] &
    Pick<SleepOperand, 'scope'>,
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
