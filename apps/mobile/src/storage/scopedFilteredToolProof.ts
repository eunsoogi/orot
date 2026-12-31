import type { EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextReport } from '../healthEvidence/healthContext/types';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../healthEvidence/healthContext/scope';
import type { SavedPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import { capturedScopedConversationPeriod } from '../aiFeatures/integration/scopedConversationPeriodCapture';
import {
  stable,
  stableEvidenceReference,
} from '../aiFeatures/integration/stableEvidenceReference';
import type { FilteredToolPeriod } from './conversationToolFilteredPeriod';
import {
  retiredScopedPeriod,
  type ScopedPeriodProof,
} from './scopedPeriodWriterProof';

type Bound = {
  reference: string;
  scope: string;
  proofs: readonly ScopedPeriodProof[];
};
const reports = new WeakMap<HealthContextReport, Bound>();
const filtered = new WeakMap<
  FilteredToolPeriod,
  readonly ScopedPeriodProof[]
>();
/** The private named filter is never persisted; only the actual original
 * selected report object can lend its live proof to stock redaction. */
export function bindScopedFilteredCapture(
  source: SavedPeriodSummarySource,
  report: HealthContextReport,
) {
  const proofs = capturedScopedConversationPeriod(source);
  if (!proofs?.length) return;
  if (healthContextRevision(source.scope, report) !== source.revision)
    throw retiredScopedPeriod();
  reports.set(report, {
    reference: stableEvidenceReference(source.reference),
    scope: stable(source.scope),
    proofs,
  });
}
export function scopedFilteredCapture(
  report: HealthContextReport,
  reference: EvidenceReference,
  scope: HealthContextScope,
) {
  const bound = reports.get(report);
  if (!bound) return;
  if (
    bound.reference !== stableEvidenceReference(reference) ||
    bound.scope !== stable(scope)
  )
    throw retiredScopedPeriod();
  return bound.proofs;
}
export function bindScopedFilteredTool(
  source: FilteredToolPeriod,
  proofs: readonly ScopedPeriodProof[],
) {
  filtered.set(source, proofs);
}
export const scopedFilteredToolProofs = (source: FilteredToolPeriod) =>
  filtered.get(source);
