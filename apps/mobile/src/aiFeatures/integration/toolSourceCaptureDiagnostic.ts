import type { EvidenceSourceKind } from '@orot/agent-runtime';
import { providerDiagnostic } from '../../providers/diagnostics';
import type { Outcome, Stage } from '../../providers/diagnosticTypes';

const stages: Record<EvidenceSourceKind, Stage> = {
  personal_record: 'tool_capture_personal',
  reviewed_memory: 'tool_capture_memory',
  generated_artifact: 'tool_capture_generated',
  external_medical: 'tool_capture_external',
};
// Match complete app-owned messages only. Unknown/private errors collapse to a fixed code.
const reasons = new Map<string, Outcome>([
  ['The generated source identity is invalid.', 'tool_generated_identity'],
  [
    'The generated summary has incomplete input lineage.',
    'tool_generated_lineage',
  ],
]);

/** Observe only failed source captures; preserve the exact result/error and never emit its text. */
export function observeCapturedToolSource<T>(
  kind: EvidenceSourceKind,
  work: () => T,
): T {
  try {
    return work();
  } catch (error) {
    try {
      providerDiagnostic(
        'storage',
        Object.prototype.hasOwnProperty.call(stages, kind)
          ? stages[kind]
          : 'tool_event_capture',
        error instanceof Error
          ? (reasons.get(error.message) ?? 'other')
          : 'other',
      );
    } catch {
      /* Optional fixed diagnostics cannot affect source validation. */
    }
    throw error;
  }
}
