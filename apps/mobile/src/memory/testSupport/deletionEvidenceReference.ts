import type { EvidenceReference } from '@orot/agent-runtime';
import type { SourceRecord, EvidenceSpan } from '@orot/domain';

export function deletionEvidenceReference(
  source: SourceRecord,
  span: EvidenceSpan,
): EvidenceReference {
  return {
    sourceKind: 'personal_record',
    sourceId: source.id,
    sourceRevision: source.ingestedAt,
    evidenceId: span.id,
    evidenceRevision: span.ingestedAt,
    locator: { kind: 'structured_record', recordId: span.id },
    effectiveTime: span.effectiveAt ?? null,
    reviewState: 'unreviewed',
  };
}
