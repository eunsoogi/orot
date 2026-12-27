import type { EvidenceBatch } from './contracts';
import { projectEvidenceReference, referenceKey, serializedReferenceKey } from './evidence';

/** A checked read keeps its raw response for the provider. Its overlap only
 * joins the canonical catalogue for an already known, byte-equal receipt.
 * A conflicting representation of that same revision is never a new fact. */
export function combineCheckedEvidencePages(
  pages: readonly EvidenceBatch[],
): EvidenceBatch | undefined {
  const known = new Map<string, EvidenceBatch['items'][number]>();
  const coverage: EvidenceBatch['coverage'][number][] = [];
  const conflicts: string[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      const key = referenceKey(item);
      const existing = known.get(key);
      if (!existing) known.set(key, item);
      else if (
        existing.content !== item.content ||
        serializedReferenceKey(projectEvidenceReference(existing)) !==
          serializedReferenceKey(projectEvidenceReference(item))
      )
        return;
    }
    // Preserve exactly what each read actually reported, including raw counts.
    for (const entry of page.coverage) coverage.push(entry);
    for (const conflict of page.conflicts) conflicts.push(conflict);
  }
  return { items: [...known.values()], coverage, conflicts };
}
