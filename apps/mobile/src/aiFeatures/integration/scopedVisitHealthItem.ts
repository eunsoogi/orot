import type { EvidenceReference } from '@orot/agent-runtime';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import { stableEvidenceReference } from './stableEvidenceReference';
import type { ScopedHealthAliasBinding } from './scopedHealthAliasBinding';

/** The exact item issued by the original Visit health reader, never an
 * equivalent model-shaped locator or a different run's registration. */
const bindings = new WeakMap<EvidenceReference, ScopedHealthAliasBinding>();
export function bindScopedVisitHealthItem(
  item: VisitQuestionEvidenceItem,
  binding: ScopedHealthAliasBinding | undefined,
) {
  if (binding?.proof) bindings.set(item, binding);
}
export function scopedVisitHealthItemBinding(reference: EvidenceReference) {
  return bindings.get(reference);
}
export function projectScopedVisitHealthItem(
  original: EvidenceReference,
  projected: VisitQuestionEvidenceItem,
  binding: ScopedHealthAliasBinding,
) {
  if (stableEvidenceReference(original) === stableEvidenceReference(projected))
    bindScopedVisitHealthItem(projected, binding);
  return projected;
}
