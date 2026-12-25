import {
  isWithinLocalDays,
  type EvidenceItem,
  type EvidenceSearchRequest,
} from '@orot/agent-runtime';

/** Shared pre-selection filter; overview grouping never widens an authorized source or instant range. */
export function scopedEvidenceItems(
  items: readonly EvidenceItem[],
  request: EvidenceSearchRequest,
  sourceKind: EvidenceItem['sourceKind'],
  manualHistoryDate?: (item: EvidenceItem) => string | undefined,
) {
  return items.filter(item => {
    if (
      item.sourceKind !== sourceKind ||
      (request.allowedScope.sourceIds &&
        !request.allowedScope.sourceIds.includes(item.sourceId))
    )
      return false;
    const range = request.allowedScope.timeRange;
    if (!range) return true;
    const from = Date.parse(range.fromInclusive);
    const to = Date.parse(range.toExclusive);
    if (!item.effectiveTime) {
      const { localDays } = request.allowedScope;
      // A record with a date and no time stands in the period by that date.
      if (localDays) return isWithinLocalDays(item.effectiveDate, localDays);
      // A document without a user-confirmed exam date cannot be placed inside or
      // outside the period. Keep it, labelled "unknown" in its app-authored header.
      if (isDateUnknownMedicalDocument(item)) return true;
      const date = manualHistoryDate?.(item);
      if (!date) return false;
      const start = Date.parse(`${date}T00:00:00.000Z`);
      return start + 24 * 60 * 60 * 1000 > from && start < to;
    }
    const value = Date.parse(item.effectiveTime);
    return (
      Number.isFinite(value) &&
      Number.isFinite(from) &&
      Number.isFinite(to) &&
      value >= from &&
      value < to
    );
  });
}

/** Matches only app-built imported-document excerpts, never other undated items. */
export function isDateUnknownMedicalDocument(item: EvidenceItem): boolean {
  const locator = item.locator;
  const kind =
    locator && typeof locator === 'object' && 'kind' in locator
      ? (locator as { readonly kind?: unknown }).kind
      : undefined;
  return (
    !item.effectiveTime &&
    (kind === 'document_range' || kind === 'text_range') &&
    item.content.startsWith('medical_document: ')
  );
}
