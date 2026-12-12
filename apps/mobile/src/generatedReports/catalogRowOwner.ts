import type {
  GeneratedReportCitationSelection,
  GeneratedReportRow,
} from './types';

const owners = new WeakMap<object, () => boolean>();

/** The database owner a catalog row was listed from. A detail opened from
 * the row is bound to it from its first read, so a database replaced between
 * the tap and the first detail reader retires the selection instead of
 * opening another database's report with the same ID. In memory only. */
export function bindCatalogRowOwner(row: object, owner: () => boolean) {
  owners.set(row, owner);
}

export function catalogRowOwner(row: object) {
  return owners.get(row);
}

/** Keep the binding when a route copies a row's or a citation's fields. */
export function carryCatalogRowOwner<
  Row extends GeneratedReportRow | GeneratedReportCitationSelection,
>(from: GeneratedReportRow | GeneratedReportCitationSelection, to: Row) {
  const owner = owners.get(from);
  if (owner) owners.set(to, owner);
  return to;
}

const deletionSelections = new WeakSet<GeneratedReportRow>();

/** Only the generated-material catalog route can transfer its deletion selection.
 * Recent rows use the same detail without promoting an open-only projection. */
export function bindCatalogDeletionSelection(row: GeneratedReportRow) {
  if (catalogRowOwner(row)?.() === true) deletionSelections.add(row);
}

export function isCatalogDeletionSelection(row: GeneratedReportRow) {
  return deletionSelections.has(row);
}
