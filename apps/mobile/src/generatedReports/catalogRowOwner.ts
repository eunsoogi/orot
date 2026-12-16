import type { SqlDatabase } from '@orot/storage';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportRow,
} from './types';

const owners = new WeakMap<object, () => boolean>();
const recentSummaryStamps = new WeakMap<object, string>();
type SelectedRecentSummary = Readonly<{
  database: SqlDatabase;
  verify: (current: () => boolean) => Promise<boolean>;
}>;
const selectedRecentSummaries = new WeakMap<object, SelectedRecentSummary>();

/** A recent read can carry a positive original revision, not authority to delete. */
export function rememberRecentSummaryStamp<Row extends GeneratedReportRow>(
  feed: boolean,
  value: unknown,
  row: Row,
): Row {
  if (feed && row.origin === 'summary' && typeof value === 'string') {
    let stamp: unknown;
    try {
      stamp = JSON.parse(value);
    } catch {
      return row;
    }
    const positive = (n: unknown) =>
      typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
    const valid =
      row.kind === 'daily_report'
        ? Array.isArray(stamp) &&
          stamp.length === 3 &&
          positive(stamp[0]) &&
          typeof stamp[1] === 'string' &&
          stamp[1].length > 0 &&
          positive(stamp[2])
        : positive(stamp);
    if (valid) recentSummaryStamps.set(row, value);
  }
  return row;
}

export function rememberRecentVisitStamp(
  row: GeneratedReportRow,
  stamp: string,
) {
  if (row.origin === 'visit' && row.kind === 'visit_questions')
    recentSummaryStamps.set(row, stamp);
}

export const recentSummaryStamp = (row: object) => recentSummaryStamps.get(row);
export const selectedRecentSummary = (row: object) =>
  selectedRecentSummaries.get(row);
export function bindSelectedRecentSummary(
  row: object,
  proof: SelectedRecentSummary,
) {
  selectedRecentSummaries.set(row, proof);
}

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
  const proof = selectedRecentSummaries.get(from);
  if (proof) selectedRecentSummaries.set(to, proof);
  return to;
}

type RecentRemovalSelection = Readonly<{
  version: string;
  visitStamp?: string;
  confirmNative: () => Promise<boolean>;
  bindGesture?: () => (() => Promise<boolean>) | null;
}>;
const recentRemovalSelections = new WeakMap<object, RecentRemovalSelection>();

/** Only a separately queried, exact catalog deletion row may register a Recent offer. */
export function bindRecentRemovalSelection(
  row: object,
  selection: RecentRemovalSelection,
) {
  recentRemovalSelections.set(row, selection);
}

export const recentRemovalSelection = (row: object) =>
  recentRemovalSelections.get(row);

const deletionSelections = new WeakSet<GeneratedReportRow>();

/** The actual catalog route or a separately certified Recent catalog match may
 * transfer deletion selection. A Recent read witness alone is not sufficient. */
export function bindCatalogDeletionSelection(row: GeneratedReportRow) {
  if (catalogRowOwner(row)?.() === true) deletionSelections.add(row);
}

export function isCatalogDeletionSelection(row: GeneratedReportRow) {
  return deletionSelections.has(row);
}
