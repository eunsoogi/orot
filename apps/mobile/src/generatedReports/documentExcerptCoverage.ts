import type { EvidenceReference } from '@orot/agent-runtime';

type Range = { readonly start: number; readonly end: number };

/** Additive evidence-source metadata. It stores no raw page or provider prose. */
export type DocumentExcerptCoverage = {
  readonly version: 1;
  readonly ranges: readonly Range[];
};

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** A window may narrow an exact retained page, never invent another locator. */
export function validDocumentExcerptCoverage(
  value: unknown,
  reference: unknown,
): value is DocumentExcerptCoverage {
  if (
    !object(value) ||
    Object.keys(value).length !== 2 ||
    value.version !== 1 ||
    !Array.isArray(value.ranges) ||
    value.ranges.length < 1 ||
    value.ranges.length > 8 ||
    !object(reference) ||
    reference.sourceKind !== 'personal_record' ||
    !object(reference.locator)
  )
    return false;
  const { kind, pageNumber, startOffset, endOffset } = reference.locator;
  if (
    kind !== 'document_range' ||
    typeof pageNumber !== 'number' ||
    !Number.isSafeInteger(pageNumber) ||
    pageNumber < 1 ||
    typeof startOffset !== 'number' ||
    typeof endOffset !== 'number' ||
    !Number.isSafeInteger(startOffset) ||
    !Number.isSafeInteger(endOffset) ||
    startOffset < 0 ||
    endOffset <= startOffset
  )
    return false;
  let previousEnd = startOffset;
  let covered = 0;
  for (const range of value.ranges) {
    if (
      !object(range) ||
      Object.keys(range).length !== 2 ||
      typeof range.start !== 'number' ||
      typeof range.end !== 'number' ||
      !Number.isSafeInteger(range.start) ||
      !Number.isSafeInteger(range.end) ||
      range.start < previousEnd ||
      range.end <= range.start ||
      range.end > endOffset ||
      range.end - range.start > 160
    )
      return false;
    covered += range.end - range.start;
    previousEnd = range.end;
  }
  // Full page identity uses the old source shape; a window receipt is partial.
  return covered < endOffset - startOffset;
}

export type AdmittedDocumentExcerpt = {
  readonly alias: EvidenceReference;
  readonly original: EvidenceReference;
  readonly coverage: DocumentExcerptCoverage;
};
