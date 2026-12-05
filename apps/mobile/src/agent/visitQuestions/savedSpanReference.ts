import type { EvidenceReference } from '@orot/agent-runtime';

const SAVED_SPAN_LOCATOR = 'saved_evidence_span';
const SAVED_REVISION = 'saved-unread';

/** A saved question's span link before any source is read. Display shows it
 * as stored; opening, reusing or saving the question reads the span then. */
export function savedSpanReference(spanId: string): EvidenceReference {
  return {
    sourceKind: 'personal_record',
    sourceId: spanId,
    sourceRevision: SAVED_REVISION,
    evidenceId: spanId,
    evidenceRevision: SAVED_REVISION,
    locator: { kind: SAVED_SPAN_LOCATOR, evidenceSpanId: spanId },
    effectiveTime: null,
    reviewState: 'unknown',
  };
}

/** The saved span ID of an unread saved link, or undefined for any other reference. */
export function savedSpanId(
  reference: EvidenceReference | undefined,
): string | undefined {
  const locator = reference?.locator as
    { readonly kind?: unknown; readonly evidenceSpanId?: unknown } | undefined;
  return reference?.sourceKind === 'personal_record' &&
    reference.sourceRevision === SAVED_REVISION &&
    locator?.kind === SAVED_SPAN_LOCATOR &&
    typeof locator.evidenceSpanId === 'string' &&
    locator.evidenceSpanId === reference.evidenceId
    ? locator.evidenceSpanId
    : undefined;
}
