import type { EvidenceReference } from '@orot/agent-runtime';

/** Match only the exact routed source reference, not a display caption or broad record. */
export function analysisSourceIdentity(reference: EvidenceReference): string {
  return JSON.stringify([
    reference.sourceKind,
    reference.sourceId,
    reference.sourceRevision,
    reference.evidenceId,
    reference.evidenceRevision,
    reference.locator,
  ]);
}
