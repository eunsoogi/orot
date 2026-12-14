import { providerDiagnostic } from '../../providers/diagnostics';
import type { Feature, Outcome, Stage } from '../../providers/diagnosticTypes';

export type OpeningDiagnosticAttribution = Feature | (() => Feature);

/** Fixed tokens only, through the existing native opt-in allowlist. Delivery means
 * the observer accepted an event, not proof of pixels or VoiceOver presentation. */
export function reportOpening(
  stage: Stage,
  outcome: Outcome,
  feature: OpeningDiagnosticAttribution = 'rag',
) {
  try {
    providerDiagnostic(
      typeof feature === 'function' ? feature() : feature,
      stage,
      outcome,
    );
  } catch {
    // Diagnostics cannot change opening, final-task or cancellation behavior.
  }
}
