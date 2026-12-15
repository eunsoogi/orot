import type { SqlDatabase } from '@orot/storage';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  projectSelectedPatternStepOperand,
  type SelectedStepOperand,
} from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import type { HealthPatternSeries } from '../../healthEvidence/healthContext/healthPatternPairing';
import { acquireIndependentReadEpoch } from '../../storage/protectedReadEpoch';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint } from './evidenceUtils';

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
    day => {
      const members = day.ids.map(id => references.get(id));
      if (members.some(reference => !reference)) return;
      const exact = members.filter(reference => reference !== undefined);
      const revision = fingerprint([
        day.count,
        day.ids.map((id, i) => [
          id,
          registry.resolve(exact[i]!)?.evidenceRevision,
        ]),
      ]);
      const id = 'selected-pattern-steps:' + revision;
      return registry.add({
        reference: {
          sourceKind: 'personal_record',
          sourceId: id,
          evidenceId: id,
          sourceRevision: revision,
          evidenceRevision: revision,
          reviewState: 'unknown',
          effectiveTime: null,
          unit: 'count',
          locator: { kind: 'selected_pattern_step_members', version: 1 },
        },
        content: 'App-verified selected step interval contributors.',
        validate: signal => registry.revalidateEvidence(exact, signal),
        async readSource(signal) {
          const proof = acquireIndependentReadEpoch(database);
          if (!proof) return { status: 'unavailable' };
          try {
            if (
              !(await snapshot.reproveSourceOwner(signal)) ||
              !(await registry.revalidateEvidence(exact, signal)) ||
              !proof.current() ||
              signal.aborted
            )
              return { status: 'changed' };
            const records = steps.records.filter(row =>
              day.ids.includes(row.record.id),
            );
            return records.length === day.ids.length
              ? {
                  status: 'available',
                  document: { sourceKind: 'personal_record', records },
                }
              : { status: 'changed' };
          } finally {
            proof.dispose();
          }
        },
      });
    },
    usePacketEnd,
  );
}
