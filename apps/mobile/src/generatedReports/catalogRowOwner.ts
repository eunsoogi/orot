import type { GeneratedReportRow } from './types';

const owners = new WeakMap<GeneratedReportRow, () => boolean>();

/** The database owner a catalog row was listed from. A detail opened from
 * the row is bound to it from its first read, so a database replaced between
 * the tap and the first detail reader retires the selection instead of
 * opening another database's report with the same ID. In memory only. */
export function bindCatalogRowOwner(
  row: GeneratedReportRow,
  owner: () => boolean,
) {
  owners.set(row, owner);
}

export function catalogRowOwner(row: GeneratedReportRow) {
  return owners.get(row);
}

/** Keep the binding when a selection copies the row's fields. */
export function carryCatalogRowOwner<Row extends GeneratedReportRow>(
  from: GeneratedReportRow,
  to: Row,
) {
  const owner = owners.get(from);
  if (owner) owners.set(to, owner);
  return to;
}
