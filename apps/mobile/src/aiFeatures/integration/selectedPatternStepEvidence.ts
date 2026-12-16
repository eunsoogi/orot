import type { SqlDatabase } from '@orot/storage';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  projectSelectedPatternStepOperand,
  type SelectedStepOperand,
} from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import type { HealthPatternSeries } from '../../healthEvidence/healthContext/healthPatternPairing';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { registerSelectedPatternMemberGroup } from './selectedPatternMemberEvidence';

/** Group exactly one already selected complete civil day into its protected citation. */
export function projectSelectedPatternStepEvidence(
  database: SqlDatabase,
  steps: SelectedStepOperand,
  scope: HealthPatternSeries['scope'],
  registry: LocalEvidenceReferenceRegistry,
  references: ReadonlyMap<string, EvidenceReference>,
  snapshot: { reproveSourceOwner(signal: AbortSignal): Promise<boolean> },
  usePacketEnd = false,
) {
  return projectSelectedPatternStepOperand(
    steps,
    scope,
    day =>
      registerSelectedPatternMemberGroup(database, registry, {
        idPrefix: 'selected-pattern-steps:',
        locatorKind: 'selected_pattern_step_members',
        content: 'App-verified selected step interval contributors.',
        unit: 'count',
        measurement: day.count,
        ids: day.ids,
        records: steps.records,
        references,
        reproveSourceOwner: snapshot.reproveSourceOwner,
      }),
    usePacketEnd,
  );
}
