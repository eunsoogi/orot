import type { EvidenceItem, EvidenceSearchRequest } from '@orot/agent-runtime';
import { stableEvidenceReference } from '../../aiFeatures/integration/stableEvidenceReference';

type Detail = 'summary' | 'daily' | 'weekly';
const issued = new WeakMap<
  EvidenceItem,
  {
    readonly detail: Detail;
    readonly reference: string;
    readonly content: string;
  }
>();

// Called only by the stock scoped read, after it resolves and freshly captures
// its exact reference. Numeric operands do not presently have a cold restore
// proof for every formula; do not mark those projections.
export function markVisitPeriodProjection(
  item: EvidenceItem,
  input: EvidenceSearchRequest['input'],
) {
  if (input.numeric !== undefined) return;
  const detail = input.detail ?? 'summary';
  if (detail !== 'summary' && detail !== 'daily' && detail !== 'weekly') return;
  issued.set(item, {
    detail,
    reference: stableEvidenceReference(item),
    content: item.content,
  });
}

export function readVisitPeriodProjection(item: EvidenceItem) {
  const value = issued.get(item);
  return value?.reference === stableEvidenceReference(item) &&
    value.content === item.content
    ? value.detail
    : undefined;
}
