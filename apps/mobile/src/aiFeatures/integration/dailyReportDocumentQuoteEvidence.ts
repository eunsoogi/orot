import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';

/** Stable ordinals from the already owned preparation. An imported document's
 * metadata is a placeholder, not a reading. Short excerpts already present
 * in the approved facts are distinct from these still-deferred positions. */
export function dailyDocumentMetadataSlots(snapshot: {
  values: readonly LocalHealthEvidenceRecord[];
  groups: readonly (readonly number[])[];
}) {
  const slots = new Set<number>();
  snapshot.groups.forEach(([position, ...rest], index) => {
    const row = position === undefined ? undefined : snapshot.values[position];
    if (
      rest.length === 0 &&
      row?.kind === 'source_record' &&
      row.record.sourceKind === 'medical_document'
    )
      slots.add(index);
  });
  return slots;
}
