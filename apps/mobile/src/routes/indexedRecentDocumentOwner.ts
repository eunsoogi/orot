import type { RecentSourceRow } from '@orot/storage';
import type { RecentMediaRow } from './recentSourceReader';

const documentOwners = new WeakMap<RecentMediaRow, () => boolean>();

/** Preserve only the indexed page's exact, protected storage owner. */
export function bindIndexedRecentDocumentOwner(
  row: RecentSourceRow,
  current: () => boolean,
): RecentMediaRow {
  const published = { ...row, key: row.id };
  if (row.kind === 'medical_document') documentOwners.set(published, current);
  return published;
}

export function indexedRecentDocumentOwner(
  row: RecentMediaRow,
): (() => boolean) | undefined {
  return row.kind === 'medical_document' ? documentOwners.get(row) : undefined;
}
